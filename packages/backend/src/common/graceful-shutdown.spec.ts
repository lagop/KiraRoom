import * as http from "http";
import { connect, type AddressInfo } from "net";
import { createGracefulShutdown } from "./graceful-shutdown";

/** A real server: what matters is what a caller sees while it stops. */
describe("orderly stop", () => {
  const times = { lameDuckMs: 150, unusedMs: 50, finishMs: 1_500, closeMs: 100 };
  let server: http.Server;
  let port: number;
  let finish: () => void;
  const exit = jest.fn();
  const close = jest.fn(async () => undefined);
  const cron = { stop: jest.fn() };
  const registry = {
    getCronJobs: () => new Map([["a", cron]]),
    getIntervals: () => ["tick"],
    deleteInterval: jest.fn(),
  };
  const app: any = { getHttpServer: () => server, get: () => registry, close };

  const get = (path: string) =>
    new Promise<{ status: number; connection?: string }>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path, agent: false, headers: { Connection: "keep-alive" } }, (res) => {
          res.resume();
          res.on("end", () => resolve({ status: res.statusCode!, connection: res.headers.connection }));
        })
        .on("error", reject);
    });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeEach(async () => {
    jest.clearAllMocks();
    server = http.createServer((req, res) => {
      if (req.url === "/slow" || req.url?.startsWith("/socket.io/")) finish = () => res.end("ok");
      else res.end("ok");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("stops the scheduled jobs at once and still answers for a moment, closing each connection", async () => {
    const stop = createGracefulShutdown(app, { times, exit, jobs: () => 0 });
    expect((await get("/")).connection).toBe("keep-alive");
    const done = stop();
    expect(cron.stop).toHaveBeenCalled();
    expect(registry.deleteInterval).toHaveBeenCalledWith("tick");
    expect(await get("/")).toEqual({ status: 200, connection: "close" });
    await done;
    await expect(get("/")).rejects.toMatchObject({ code: "ECONNREFUSED" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("lets a request in hand end, and refuses new ones meanwhile", async () => {
    const stop = createGracefulShutdown(app, { times, exit, jobs: () => 0 });
    const slow = get("/slow");
    await wait(50);
    const done = stop();
    await wait(300);
    await expect(get("/")).rejects.toMatchObject({ code: "ECONNREFUSED" });
    expect(close).not.toHaveBeenCalled();
    finish();
    expect((await slow).status).toBe(200);
    await done;
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("closes the connections opened and not used yet, so nothing is sent down them", async () => {
    let jobs = 1;
    const stop = createGracefulShutdown(app, { times, exit, jobs: () => jobs });
    const unused = connect(port, "127.0.0.1");
    await new Promise((r) => unused.once("connect", r));
    const closed = new Promise((r) => unused.once("close", r));
    unused.on("error", () => undefined);
    const done = stop();
    await closed;
    expect(exit).not.toHaveBeenCalled();
    jobs = 0;
    await done;
  });

  it("waits for a scheduled job in hand, but not for ever", async () => {
    let jobs = 1;
    const stop = createGracefulShutdown(app, { times, exit, jobs: () => jobs });
    const done = stop();
    await wait(400);
    expect(exit).not.toHaveBeenCalled();
    jobs = 0;
    await done;
    expect(exit).toHaveBeenCalledTimes(1);

    exit.mockClear();
    const stuck = createGracefulShutdown(app, { times: { ...times, finishMs: 200 }, exit, jobs: () => 1 });
    await stuck();
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("does not wait for the open live-notice connections, and a second notice changes nothing", async () => {
    const stop = createGracefulShutdown(app, { times, exit, jobs: () => 0 });
    const open = get("/socket.io/?transport=polling").catch(() => undefined);
    await wait(50);
    const started = Date.now();
    await Promise.all([stop(), stop()]);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(exit).toHaveBeenCalledTimes(1);
    finish();
    await open;
  });

  it("ends even if closing the app fails", async () => {
    close.mockRejectedValueOnce(new Error("redis gone"));
    await createGracefulShutdown(app, { times, exit, jobs: () => 0 })();
    expect(exit).toHaveBeenCalledWith(0);
  });
});
