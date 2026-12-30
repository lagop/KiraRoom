import { Injectable, Optional } from "@nestjs/common";
import { RedisService } from "../common/cache/redis.service";

export type WatchName = "sums_check" | "booking_probe";
export interface WatchRun {
  at: string;
  ok: boolean;
  /** What went wrong, for the console. */
  detail?: string;
}

const KEEP_SECONDS = 14 * 86_400;

/**
 * When each automatic check last ran and how it went. An alert that never
 * comes looks the same whether all is well or nobody is looking: the console
 * shows this (GET /monitoring).
 */
@Injectable()
export class WatchLogService {
  constructor(@Optional() private readonly redis?: RedisService) {}

  async record(name: WatchName, run: WatchRun): Promise<void> {
    await this.redis?.set(`watch:last:${name}`, JSON.stringify(run), KEEP_SECONDS).catch(() => undefined);
  }

  async last(name: WatchName): Promise<WatchRun | null> {
    try {
      const raw = await this.redis?.get(`watch:last:${name}`);
      return raw ? (JSON.parse(raw) as WatchRun) : null;
    } catch {
      return null;
    }
  }
}
