import { describe, expect, it } from "vitest";
import { CodexError } from "@crawl-automation/platform";
import { AccountPace, PACE, accountPace, isAccountRefusal } from "./account-pace.js";

const signal = new AbortController().signal;

function paced() {
  let time = 0;
  const changes: string[] = [];
  const pace = new AccountPace(
    {
      now: () => time,
      wait: async (ms) => {
        time += ms;
      },
    },
    (rate, reason) => changes.push(`${reason} ${rate}`),
  );
  return { pace, changes, now: () => time };
}

describe("model account pace", () => {
  it("starts turns one by one, evenly spaced, also when they are asked for together", async () => {
    const { pace } = paced();
    const starts = await Promise.all([pace.turn(signal), pace.turn(signal), pace.turn(signal)]);
    const sorted = starts.toSorted((one, other) => one - other);
    expect(sorted[0]).toBe(0);
    expect((sorted[1] ?? 0) - (sorted[0] ?? 0)).toBeGreaterThanOrEqual(60_000 / PACE.start);
    expect((sorted[2] ?? 0) - (sorted[1] ?? 0)).toBeGreaterThanOrEqual(60_000 / PACE.start);
  });

  it("climbs one a minute every two steady minutes, up to its most", async () => {
    const { pace, changes, now } = paced();
    while (now() < PACE.climbAfterMs + 60_000) {
      await pace.turn(signal);
    }
    expect(changes).toEqual(["climb 4"]);
    while (now() < 60 * 60_000) {
      await pace.turn(signal);
    }
    expect(pace.rate).toBe(PACE.most);
  });

  it("a refusal holds the account a minute and halves the rate once for turns already running", async () => {
    const { pace, changes, now } = paced();
    while (pace.rate < 8) {
      await pace.turn(signal);
    }
    const first = await pace.turn(signal);
    const second = await pace.turn(signal);
    changes.length = 0;
    pace.refused(second);
    pace.refused(first);
    expect(changes).toEqual(["refused 4"]);
    const refusedAt = now();
    expect((await pace.turn(signal)) - refusedAt).toBeGreaterThanOrEqual(PACE.holdMs);
    for (let i = 0; i < 5; i++) {
      pace.refused(await pace.turn(signal));
    }
    expect(pace.rate).toBe(PACE.least);
  });

  it("a cancelled wait starts nothing", async () => {
    const { pace } = paced();
    await expect(pace.turn(AbortSignal.abort(new Error("cancelled")))).rejects.toThrow("cancelled");
  });

  it("is one per Codex home", () => {
    expect(accountPace("/home/a")).toBe(accountPace("/home/a"));
    expect(accountPace("/home/a")).not.toBe(accountPace("/home/b"));
  });

  it("knows a refusal from the detail production logged on 2026-12-30, and nothing else", () => {
    const failure = (detail?: string) =>
      new CodexError("TEXT.CODEX_TURN_FAILED", "unknown", detail);
    const logged =
      'exceeded retry limit, last status: 429 Too Many Requests, request id: x | {"responseTooManyFailedAttempts":{"httpStatusCode":429}}';
    expect(isAccountRefusal(failure(logged))).toBe(true);
    expect(isAccountRefusal(failure("stream disconnected"))).toBe(false);
    expect(isAccountRefusal(failure())).toBe(false);
    expect(isAccountRefusal(new Error(logged))).toBe(false);
  });
});
