import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AssistantModule } from "../assistant/assistant.module";
import { PrismaModule } from "../common/prisma/prisma.module";
import { PlatformModule } from "../platform/platform.module";
import { VoiceKeyGuard, VoiceKeysService } from "./voice-keys.service";
import { VoicePacksService } from "./voice-packs.service";
import { VoiceUsageModule } from "./voice-usage.module";
import { VoiceController } from "./voice.controller";
import { VoiceService } from "./voice.service";

/** «Copiloto por voz»: off unless VOICE_ENABLED=true, a provider has its key and the salon has the add-on. */
@Module({
  imports: [ConfigModule, PrismaModule, PlatformModule, AssistantModule, VoiceUsageModule],
  controllers: [VoiceController],
  providers: [VoiceService, VoiceKeysService, VoiceKeyGuard, VoicePacksService],
})
export class VoiceModule {}
