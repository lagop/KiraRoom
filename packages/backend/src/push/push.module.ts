import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { PrismaModule } from "../common/prisma/prisma.module";
import { PushController } from "./push.controller";
import { PushService } from "./push.service";

/**
 * Web push to the salon team's phones and browsers (VAPID): new bookings,
 * cancellations and changes of time. Off without VAPID keys.
 */
@Module({
  // JwtModule: only to read the session id of the refresh cookie (its secret is passed per call).
  imports: [PrismaModule, ConfigModule, JwtModule.register({})],
  controllers: [PushController],
  providers: [PushService],
  exports: [PushService],
})
export class PushModule {}
