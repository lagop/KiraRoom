-- The console answers a report: what was last written to whoever sent it, and when.
ALTER TABLE "bug_reports" ADD COLUMN "reply" TEXT;
ALTER TABLE "bug_reports" ADD COLUMN "repliedAt" TIMESTAMP(3);
