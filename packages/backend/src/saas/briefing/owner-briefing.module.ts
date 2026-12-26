import { Module } from "@nestjs/common";
import { PrismaModule } from "../../common/prisma/prisma.module";
import { NotificationsModule } from "../../notifications/notifications.module";
import { PlatformModule } from "../../platform/platform.module";
import { VirtualReceptionistModule } from "../../virtual-receptionist/virtual-receptionist.module";
import { SaasModule } from "../saas.module";
import { OwnerBriefingController } from "./owner-briefing.controller";
import { OwnerBriefingDataService } from "./owner-briefing-data.service";
import { OwnerBriefingScheduler } from "./owner-briefing.scheduler";
import { OwnerBriefingWriterService } from "./owner-briefing-writer.service";

/**
 * The platform owner's daily briefing. A module of its own because it needs
 * the LLM layer (VirtualReceptionistModule), which SaasModule does not.
 */
@Module({
  imports: [PrismaModule, SaasModule, PlatformModule, NotificationsModule, VirtualReceptionistModule],
  controllers: [OwnerBriefingController],
  providers: [OwnerBriefingDataService, OwnerBriefingWriterService, OwnerBriefingScheduler],
})
export class OwnerBriefingModule {}
