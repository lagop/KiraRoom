import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "../common/prisma/prisma.module";
import { FeatureFlagModule } from "../common/feature-flags/feature-flag.module";
import { TranscriptionService } from "./transcription.service";
import { VoiceUsageService } from "./voice-usage.service";

/** What the Copilot needs of voice. VoiceModule, which needs the Copilot, imports this one too. */
@Module({
  imports: [ConfigModule, PrismaModule, FeatureFlagModule],
  providers: [TranscriptionService, VoiceUsageService],
  exports: [TranscriptionService, VoiceUsageService],
})
export class VoiceUsageModule {}
