import * as fs from "fs";
import * as path from "path";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Interval, ScheduleModule } from "@nestjs/schedule";
import { MonitoredJob } from "./ops-alerts/ops-alert-sink";
import { runningJobs } from "./running-jobs";
import { scheduleOptions } from "./scheduling";

describe("scheduled jobs while a version replaces another", () => {
  it("only the relief instance leaves them alone", () => {
    const on = { cronJobs: true, intervals: true, timeouts: true };
    expect(scheduleOptions({})).toEqual(on);
    expect(scheduleOptions({ RELIEF_INSTANCE: "false" })).toEqual(on);
    expect(scheduleOptions({ RELIEF_INSTANCE: "true" })).toEqual({ cronJobs: false, intervals: false, timeouts: false });
  });

  it.each([
    ["false", true],
    ["true", false],
  ])("RELIEF_INSTANCE=%s: the jobs run = %s", async (relief, runs) => {
    const tick = jest.fn();
    @Injectable()
    class Job {
      @Interval(20)
      run(): void {
        tick();
      }
    }
    @Module({
      imports: [ScheduleModule.forRoot(scheduleOptions({ RELIEF_INSTANCE: relief }))],
      providers: [Job],
    })
    class App {}
    const app = await NestFactory.createApplicationContext(App, { logger: false });
    await new Promise((r) => setTimeout(r, 150));
    await app.close();
    expect(tick.mock.calls.length > 0).toBe(runs);
  });

  it("every module that starts the scheduler asks", () => {
    const src = path.resolve(__dirname, "..");
    const calls = (fs.readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".module.ts"))
      .flatMap((f) => fs.readFileSync(path.join(src, f), "utf8").match(/ScheduleModule\.forRoot\(.*$/gm) ?? []);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toContain("ScheduleModule.forRoot(scheduleOptions())");
  });

  it("counts a job while it runs, also when it fails", async () => {
    let end!: () => void;
    class Jobs {
      @MonitoredJob("test.slow")
      slow(): Promise<void> {
        return new Promise((r) => (end = r));
      }
      @MonitoredJob("test.fails")
      async fails(): Promise<void> {
        throw new Error("no");
      }
    }
    const jobs = new Jobs();
    const slow = jobs.slow();
    expect(runningJobs()).toBe(1);
    end();
    await slow;
    await jobs.fails();
    expect(runningJobs()).toBe(0);
  });
});
