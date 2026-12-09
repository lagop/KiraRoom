import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { FeatureFlagModule } from '../common/feature-flags/feature-flag.module';
import { VirtualReceptionistModule } from '../virtual-receptionist/virtual-receptionist.module';
import { BugReportModule } from '../bug-reports/bug-report.module';
import { AssistantModule } from '../assistant/assistant.module';
import { HelpController } from './help.controller';
import { SupportAssistantService } from './support-assistant.service';

@Module({
  // AssistantModule: the monthly AI budget shared with the Copilot.
  imports: [PrismaModule, FeatureFlagModule, VirtualReceptionistModule, BugReportModule, AssistantModule],
  controllers: [HelpController],
  providers: [SupportAssistantService],
})
export class HelpModule {}
