import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { VOICE_AUDIO_RATE, VOICE_ORDER_MAX_SECONDS } from "@kira/shared";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Public } from "../auth/decorators/public.decorator";
import { Roles, SALON_MANAGERS, SALON_TEAM } from "../auth/decorators/roles.decorator";
import { ParseCuidPipe } from "../assistant/parse-cuid.pipe";
import { NotDuringSupport } from "../common/decorators/not-during-support.decorator";
import { CreateVoiceKeyDto, SiriOrderDto, VoiceOrderDto } from "./voice.dto";
import { VoiceKeyGuard, VoiceKeysService } from "./voice-keys.service";
import { VoicePacksService } from "./voice-packs.service";
import { VoiceService, type VoiceUser } from "./voice.service";

/** In memory only, never a temporary file; a second over the longest order. */
const AUDIO = FileInterceptor("audio", {
  limits: { fileSize: (VOICE_ORDER_MAX_SECONDS + 1) * VOICE_AUDIO_RATE * 2, files: 1, fields: 4, fieldSize: 100 },
});

type Audio = { buffer?: Buffer } | undefined;

function bytesOf(file: Audio): Buffer {
  if (!file?.buffer?.length) throw new BadRequestException("audio is required");
  return file.buffer;
}

/**
 * «Copiloto por voz». Not during a support session: an order spends what the
 * salon paid for, and would be given in the owner's name.
 */
@ApiTags("voice")
@Controller("voice")
export class VoiceController {
  constructor(
    private readonly voice: VoiceService,
    private readonly keys: VoiceKeysService,
    private readonly packs: VoicePacksService,
  ) {}

  @Get("status")
  @ApiBearerAuth()
  @Roles(...SALON_TEAM)
  @ApiOperation({ summary: "Whether this salon has voice, and the orders left this month" })
  status(@CurrentUser() user: VoiceUser) {
    return this.voice.status(user);
  }

  @Post("orders")
  @ApiBearerAuth()
  @Roles(...SALON_TEAM)
  @NotDuringSupport()
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  @UseInterceptors(AUDIO)
  @ApiOperation({ summary: "One spoken order: its words, to be sent to the Copilot" })
  order(@CurrentUser() user: VoiceUser, @UploadedFile() file: Audio, @Body() body: VoiceOrderDto) {
    return this.voice.order(user, bytesOf(file), {
      source: body.source ?? "tap",
      phrase: body.phrase === "true",
    });
  }

  @Post("approvals/:id/decision")
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @Roles(...SALON_TEAM)
  @NotDuringSupport()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @UseInterceptors(AUDIO)
  @ApiOperation({ summary: "The spoken answer to a pending action" })
  decide(@CurrentUser() user: VoiceUser, @Param("id", ParseCuidPipe) id: string, @UploadedFile() file: Audio) {
    return this.voice.decide(user, id, bytesOf(file));
  }

  @Post("pack-checkout")
  @ApiBearerAuth()
  @Roles(...SALON_MANAGERS)
  @NotDuringSupport()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "Stripe page to buy a bono of voice orders" })
  packCheckout(@CurrentUser() user: VoiceUser) {
    return this.packs.createCheckout(user.tenantId);
  }

  @Get("keys")
  @ApiBearerAuth()
  @Roles(...SALON_TEAM)
  @ApiOperation({ summary: "My keys for the Siri shortcut (never the key itself)" })
  async listKeys(@CurrentUser() user: VoiceUser) {
    return { keys: await this.keys.list(user) };
  }

  @Post("keys")
  @ApiBearerAuth()
  @Roles(...SALON_TEAM)
  @NotDuringSupport()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "A new key for the Siri shortcut, shown this once" })
  createKey(@CurrentUser() user: VoiceUser, @Body() body: CreateVoiceKeyDto) {
    return this.keys.create(user, body.name ?? "");
  }

  @Delete("keys/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @Roles(...SALON_TEAM)
  @NotDuringSupport()
  @ApiOperation({ summary: "Revoke one of my keys" })
  revokeKey(@CurrentUser() user: VoiceUser, @Param("id", ParseCuidPipe) id: string) {
    return this.keys.revoke(user, id);
  }

  /** Public for the session guard only: VoiceKeyGuard lets in a shortcut's key and nothing else. */
  @Post("siri")
  @HttpCode(HttpStatus.OK)
  @Public()
  @UseGuards(VoiceKeyGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: "An order dictated to Siri; answers the text to read out" })
  siri(@Req() req: { voiceUser: VoiceUser }, @Body() body: SiriOrderDto) {
    return this.voice.siri(req.voiceUser, body.text ?? "");
  }
}
