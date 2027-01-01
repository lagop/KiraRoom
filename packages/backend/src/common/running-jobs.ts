/**
 * How many scheduled jobs (@MonitoredJob) are running right now. The orderly
 * stop waits for them (graceful-shutdown.ts): a campaign half sent or a
 * reminder sent and not yet marked is worse than a slower stop.
 */
let running = 0;

export function jobStarted(): void {
  running++;
}

export function jobEnded(): void {
  running = Math.max(0, running - 1);
}

export function runningJobs(): number {
  return running;
}
