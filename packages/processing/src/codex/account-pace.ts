import { setTimeout as delay } from "node:timers/promises";
import { CodexError, createLogger } from "@crawl-automation/platform";

/** Model turns started per minute on one account. */
export const PACE = {
  start: 3,
  least: 2,
  most: 20,
  /** No refusal for this long, with turns waiting for their place: one more per minute. */
  climbAfterMs: 120_000,
  /** After a refusal the account starts nothing for this long. */
  holdMs: 60_000,
} as const;

/** A refused turn is asked again at most this many times. */
export const REFUSED_RETRIES = 2;

export interface PaceClock {
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

const systemClock: PaceClock = {
  now: () => Date.now(),
  wait: async (ms, signal) => {
    await delay(ms, undefined, { signal });
  },
};

/** 429: the account refused the turn before the model did any work. */
export function isAccountRefusal(error: unknown): boolean {
  return (
    error instanceof CodexError &&
    /last status: 429\b|"httpStatusCode":429\b/.test(error.detail ?? "")
  );
}

/**
 * How fast one model account starts turns (owner 2026-12-30, KAN-341). The account refuses turns started close
 * together, not turns running side by side: on 2026-12-30, 5 of 11 calls that were the fourth or later within 60 s got
 * 429, and 1 of 147 others. So turns start one by one, evenly spaced; how many run at once is not limited here. The
 * rate finds the account's own limit: it climbs while nothing is refused and halves after a refusal.
 */
export class AccountPace {
  private perMinute: number = PACE.start;
  private nextStart = 0;
  private steadySince: number;
  private lastCut = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly clock: PaceClock = systemClock,
    private readonly changed: (perMinute: number, reason: "climb" | "refused") => void = () =>
      undefined,
  ) {
    this.steadySince = clock.now();
  }

  get rate(): number {
    return this.perMinute;
  }

  /** Waits for this turn's place and returns when it started. */
  async turn(signal: AbortSignal): Promise<number> {
    for (;;) {
      signal.throwIfAborted();
      const now = this.clock.now();
      if (now >= this.nextStart) {
        this.nextStart = now + 60_000 / this.perMinute;
        return now;
      }
      this.climb(now);
      // At most a second at a time: a hold set, or a place freed, while waiting is seen.
      await this.clock.wait(Math.min(this.nextStart - now, 1_000), signal);
    }
  }

  /** Turns started before the last cut say nothing new about the slower rate; they only hold the account again. */
  refused(startedAt: number): void {
    const now = this.clock.now();
    this.nextStart = Math.max(this.nextStart, now + PACE.holdMs);
    this.steadySince = now + PACE.holdMs;
    if (startedAt <= this.lastCut) {
      return;
    }
    this.lastCut = now;
    this.perMinute = Math.max(PACE.least, Math.floor(this.perMinute / 2));
    this.changed(this.perMinute, "refused");
  }

  /** Only while a turn waits: an idle account proves nothing about a faster rate. */
  private climb(now: number): void {
    if (this.perMinute < PACE.most && now - this.steadySince >= PACE.climbAfterMs) {
      this.perMinute += 1;
      this.steadySince = now;
      this.changed(this.perMinute, "climb");
    }
  }
}

const accounts = new Map<string, AccountPace>();

/** One pace per signed-in Codex home, shared by every model client of this process. */
export function accountPace(codexHome: string): AccountPace {
  const known = accounts.get(codexHome);
  if (known) {
    return known;
  }
  const log = createLogger({ name: "model-account" });
  const pace = new AccountPace(systemClock, (turnsPerMinute, reason) =>
    log.info({ turnsPerMinute, reason }, "model account pace changed"),
  );
  accounts.set(codexHome, pace);
  return pace;
}
