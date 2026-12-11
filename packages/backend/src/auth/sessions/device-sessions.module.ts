import { Module } from "@nestjs/common";
import { PrismaModule } from "../../common/prisma/prisma.module";
import { AuditLogService } from "../../saas/audit-log.service";
import { DeviceSessionsService } from "./device-sessions.service";
import { MySessionsController, TeamSessionsController } from "./device-sessions.controller";

/** «Tus dispositivos» and the team screen's «Cerrar sesión en sus dispositivos». */
@Module({
  imports: [PrismaModule],
  controllers: [MySessionsController, TeamSessionsController],
  providers: [DeviceSessionsService, AuditLogService],
})
export class DeviceSessionsModule {}
