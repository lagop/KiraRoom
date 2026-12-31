import { Logger } from "@nestjs/common";
import * as Sentry from "@sentry/node";
import type { OpsAlertKind } from "./ops-alert.service";
import { jobEnded, jobStarted } from "../running-jobs";
import { scrubText } from "./scrub-text";

/**
 * Where scheduled-job failures go, without each scheduler injecting a
 * service: OpsAlertService registers itself here when the app starts. In
 * unit tests nothing is registered and a failure is only logged.
 */
type Sink = (kind: OpsAlertKind, title: string, detail: string, scope?: string) => Promise<unknown>;

let sink: Sink | null = null;

export function setOpsAlertSink(next: Sink | null): void {
  sink = next;
}

const logger = new Logger("ScheduledJob");

/**
 * An ops alert from code that cannot inject OpsAlertService (the LLM layer,
 * which the alerts module's own imports depend on). Never throws; nothing
 * happens before the alerts module has started.
 */
export async function reportOpsAlert(kind: OpsAlertKind, title: string, detail: string, scope?: string): Promise<void> {
  if (!sink) return;
  try {
    await sink(kind, title, detail, scope);
  } catch {
    /* the sink logs its own failures */
  }
}

/**
 * Report a scheduled job that failed: the log, GlitchTip (when a DSN is
 * set) and an email to the platform owner (at most one an hour). Never
 * throws.
 */
export async function reportJobFailure(job: string, err: unknown): Promise<void> {
  const error = err instanceof Error ? err : new Error(String(err));
  logger.error(`Scheduled job ${job} failed: ${error.message}`, error.stack);
  try {
    Sentry.captureException(error, { tags: { job } });
  } catch {
    /* reporting must not break the job runner */
  }
  if (!sink) return;
  try {
    await sink("job_failed", job, `${error.message}\n\n${(error.stack ?? "").split("\n").slice(0, 8).join("\n")}`);
  } catch {
    /* the sink logs its own failures */
  }
}

/** Items listed in one email; the rest are counted. */
const MAX_LISTED = 20;

/**
 * The items of a scheduled job that failed while the job went on with the
 * rest. A job that goes salon by salon catches each one's error so it does
 * not stop the others, and that error only reached the log: a salon could go
 * without its emails for weeks with nobody told.
 *
 *   const failures = new JobFailures("FounderLettersService.hourly");
 *   for (const t of tenants) {
 *     try { ... } catch (err) { failures.add(t.id, err); }
 *   }
 *   await failures.report();
 *
 * `report` never throws, does nothing when all went well, and sends at most
 * one email a day per job.
 */
export class JobFailures {
  private readonly items: Array<{ who: string; message: string }> = [];
  private first: Error | null = null;

  constructor(private readonly job: string) {}

  /** `who`: the id of the salon, campaign, reminder... never a name or an email. */
  add(who: string, err: unknown): void {
    const error = err instanceof Error ? err : new Error(String(err));
    this.first ??= error;
    this.items.push({ who, message: scrubText(error.message, 300) });
  }

  get count(): number {
    return this.items.length;
  }

  async report(): Promise<void> {
    if (!this.first) return;
    const listed = this.items.slice(0, MAX_LISTED).map((i) => `${i.who}: ${i.message}`);
    const more = this.items.length - listed.length;
    try {
      Sentry.captureException(this.first, { tags: { job: this.job, partial: "true" }, extra: { failed: this.items.length } });
    } catch {
      /* reporting must not break the job runner */
    }
    await reportOpsAlert(
      "job_partial",
      `${this.job}: ${this.items.length} con error`,
      [...listed, ...(more > 0 ? [`y ${more} más`] : [])].join("\n"),
      this.job,
    );
  }
}

/**
 * Wraps a @Cron / @Interval method: if it throws, the failure is reported
 * (reportJobFailure) instead of only reaching @nestjs/schedule's log line.
 * Put it under @Cron; it copies existing metadata to the wrapper either way.
 *
 *   @Cron(CronExpression.EVERY_HOUR)
 *   @MonitoredJob("billing.expireTrials")
 *   async expireTrials() { ... }
 */
export function MonitoredJob(job: string): MethodDecorator {
  return (_target, _key, descriptor: PropertyDescriptor) => {
    const original = descriptor.value as (...args: unknown[]) => unknown;
    const wrapped = async function (this: unknown, ...args: unknown[]) {
      jobStarted();
      try {
        return await original.apply(this, args);
      } catch (err) {
        await reportJobFailure(job, err);
        return undefined;
      } finally {
        jobEnded();
      }
    };
    for (const key of Reflect.getMetadataKeys(original)) {
      Reflect.defineMetadata(key, Reflect.getMetadata(key, original), wrapped);
    }
    Object.defineProperty(wrapped, "name", { value: original.name });
    descriptor.value = wrapped;
    return descriptor;
  };
}
