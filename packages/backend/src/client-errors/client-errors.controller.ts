import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { Public } from "../auth/decorators/public.decorator";
import { ClientErrorDto } from "./client-error.dto";
import { ClientErrorsService } from "./client-errors.service";

/**
 * Where the web app says that a screen broke (frontend lib/report-error.ts).
 * Public: the booking pages break for people with no account. It answers
 * the same whatever it does with the report.
 */
@ApiExcludeController()
@Controller("client-errors")
export class ClientErrorsController {
  constructor(private readonly service: ClientErrorsService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async receive(@Body() dto: ClientErrorDto): Promise<void> {
    await this.service.record(dto).catch(() => undefined);
  }
}
