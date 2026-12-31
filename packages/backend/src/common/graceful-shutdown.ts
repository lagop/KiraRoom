import type { Server, IncomingMessage, ServerResponse } from "http";
import type { Socket } from "net";
import { Logger, type INestApplication } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import { runningJobs } from "./running-jobs";

/**
 * The orderly stop when a new version replaces this one.
 *
 * The backend ignored Docker's stop notice (SIGTERM): it went on for ten
 * seconds and was then killed with whatever it had in hand. Those ten seconds
 * were most of the cut in every deploy, and a sale being saved at that moment
 * ended in an error.
 *
 * Traefik no longer sends here by then (switch-version.sh drains it first);
 * this is for what is in hand and for whoever calls without going through it.
 *
 *   1. No new scheduled jobs. Requests are still answered for `lameDuckMs`,
 *      each closing its connection, so the proxy keeps none open to us.
 *   2. No new connections, and the ones nobody is using are closed: the proxy
 *      gets "refused" and retries on the other instance (the retry middleware
 *      in docker-compose.prod.yml).
 *   3. What was in hand ends, up to `finishMs`.
 *   4. The app closes (sockets, queue, Redis, database) and the process ends.
 *
 * The whole must fit in the service's `stop_grace_period` (compose, 45 s).
 */
export interface ShutdownTimes {
  lameDuckMs: number;
  unusedMs: number;
  finishMs: number;
  closeMs: number;
}

export const SHUTDOWN_TIMES: ShutdownTimes = { lameDuckMs: 1_500, unusedMs: 500, finishMs: 30_000, closeMs: 5_000 };

interface Options {
  times?: ShutdownTimes;
  exit?: (code: number) => void;
  jobs?: () => number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Live notices keep a request open for as long as the page is: nothing to wait for. */
const isLiveChannel = (req: IncomingMessage) => (req.url ?? "").startsWith("/socket.io/");

export function createGracefulShutdown(app: INestApplication, options: Options = {}): () => Promise<void> {
  const logger = new Logger("Shutdown");
  const { times = SHUTDOWN_TIMES, exit = (code) => process.exit(code), jobs = runningJobs } = options;
  const server = app.getHttpServer() as Server;
  const sockets = new Set<Socket>();
  const busy = new Set<Socket>();
  let requests = 0;
  let closing = false;
  let stopping: Promise<void> | null = null;

  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  // First in line, so the header is set before anybody answers.
  server.prependListener("request", (req: IncomingMessage, res: ServerResponse) => {
    if (stopping) res.setHeader("Connection", "close");
    if (isLiveChannel(req)) return;
    requests++;
    busy.add(req.socket);
    res.once("close", () => {
      requests--;
      busy.delete(req.socket);
      if (closing) req.socket.destroySoon();
    });
  });

  const stop = async () => {
    logger.log("Stopping: a new version takes over");
    stopSchedules(app, logger);
    await wait(times.lameDuckMs);

    closing = true;
    server.close();
    // Node leaves open a connection that never carried a request, and callers
    // keep a few of those ready: a sale sent down one later would be lost half
    // way. Not at once, for the request that is arriving at this moment.
    await wait(times.unusedMs);
    for (const socket of sockets) if (!busy.has(socket)) socket.destroy();
    const deadline = Date.now() + times.finishMs;
    while ((requests > 0 || jobs() > 0) && Date.now() < deadline) await wait(50);
    if (requests > 0 || jobs() > 0) {
      logger.warn(`Stopping with ${requests} request(s) and ${jobs()} job(s) unfinished after ${times.finishMs / 1000} s`);
    }

    try {
      await Promise.race([app.close(), wait(times.closeMs)]);
    } catch (err) {
      logger.warn(`Closing the app failed: ${(err as Error).message}`);
    }
    logger.log("Stopped");
    exit(0);
  };

  return () => (stopping ??= stop());
}

function stopSchedules(app: INestApplication, logger: Logger): void {
  try {
    const registry = app.get(SchedulerRegistry, { strict: false });
    registry.getCronJobs().forEach((job) => void job.stop());
    for (const name of registry.getIntervals()) registry.deleteInterval(name);
  } catch (err) {
    logger.warn(`Could not stop the scheduled jobs: ${(err as Error).message}`);
  }
}

/** Call once the app is listening. */
export function installGracefulShutdown(app: INestApplication): void {
  const stop = createGracefulShutdown(app);
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
}
