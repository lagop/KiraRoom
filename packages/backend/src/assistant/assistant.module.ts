import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../common/prisma/prisma.module';
import { VirtualReceptionistModule } from '../virtual-receptionist/virtual-receptionist.module';
import { PlatformModule } from '../platform/platform.module';
import { FeatureFlagModule } from '../common/feature-flags/feature-flag.module';
import { WaitListModule } from '../wait-list/wait-list.module';
import { AppointmentsModule } from '../appointments/appointments.module';
import { VoiceUsageModule } from '../voice/voice-usage.module';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { AssistantGateway } from './assistant.gateway';
import { SalonCopilotToolsService } from './tools/salon-copilot-tools';
import { ActionApprovalService } from './action-approval.service';
import { AssistantTierService } from './assistant-tier.service';
import { CopilotRetentionScheduler } from './copilot-retention.scheduler';

/**
 * P2A-staff-copilot: the in-app assistant module.
 *
 * Imports the existing LLM infrastructure (VirtualReceptionistModule →
 * LLMService) and the PlatformModule (for the platform-wide provider
 * config) so we re-use the same Anthropic / OpenAI / Google
 * route the customer chatbot uses. The copilot has its own tool set
 * and its own conversation tables.
 */
@Module({
  // WaitListModule: close_waitlist_slot sends the notices through the
  // wait-list's own "Avisar" path.
  // AppointmentsModule: mark_no_show changes the status through the
  // appointment's own path (transition table, notice, activity log).
  imports: [ConfigModule, PrismaModule, VirtualReceptionistModule, PlatformModule, FeatureFlagModule, WaitListModule, AppointmentsModule, VoiceUsageModule],
  controllers: [AssistantController],
  providers: [
    AssistantService,
    AssistantGateway,
    SalonCopilotToolsService,
    ActionApprovalService,
    AssistantTierService,
    CopilotRetentionScheduler,
  ],
  exports: [AssistantService, SalonCopilotToolsService, ActionApprovalService, AssistantTierService],
})
export class AssistantModule {}
