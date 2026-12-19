import { Module } from "@nestjs/common";
import { PrismaModule } from "../common/prisma/prisma.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { LeadsController } from "./leads/leads.controller";
import { LeadsService } from "./leads/leads.service";

/** What brings salons to KiraRoom: the email form of kiraroom.com. */
@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class GrowthModule {}
