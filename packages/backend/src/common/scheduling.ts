import type { ScheduleModuleOptions } from "@nestjs/schedule";

/**
 * While a new version replaces the old one, ops/deploy/switch-version.sh keeps
 * a second backend up for about a minute (RELIEF_INSTANCE=true) so somebody
 * always answers. That one serves requests and runs no scheduled job: two
 * instances running them at once could send the same reminder twice.
 *
 * Every ScheduleModule.forRoot() takes these options (scheduling.spec.ts).
 */
export function isReliefInstance(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RELIEF_INSTANCE === "true";
}

export function scheduleOptions(env: NodeJS.ProcessEnv = process.env): ScheduleModuleOptions {
  const run = !isReliefInstance(env);
  return { cronJobs: run, intervals: run, timeouts: run };
}
