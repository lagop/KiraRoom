import { Module } from "@nestjs/common";
import { AppointmentsModule } from "../appointments/appointments.module";
import { PrismaModule } from "../common/prisma/prisma.module";
import { BookingProbeService } from "./booking-probe.service";
import { MonitoringController } from "./monitoring.controller";
import { MonitoringService } from "./monitoring.service";
import { SumsCheckService } from "./sums-check.service";
import { WatchLogService } from "./watch-log.service";

/** What looks for faults by itself (docs/observability.md). OpsAlertService and RedisService are global. */
@Module({
  imports: [PrismaModule, AppointmentsModule],
  controllers: [MonitoringController],
  providers: [WatchLogService, SumsCheckService, BookingProbeService, MonitoringService],
})
export class MonitoringModule {}
