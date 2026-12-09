import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { FeatureFlagModule } from '../common/feature-flags/feature-flag.module';
import { VirtualReceptionistModule } from '../virtual-receptionist/virtual-receptionist.module';
import { BugReportModule } from '../bug-reports/bug-report.module';
import { HelpController } from './help.controller';
import { SupportAssistantService } from './support-assistant.service';

@Module({
  imports: [PrismaModule, FeatureFlagModule, VirtualReceptionistModule, BugReportModule],
  controllers: [HelpController],
  providers: [SupportAssistantService],
})
export class HelpModule {}
