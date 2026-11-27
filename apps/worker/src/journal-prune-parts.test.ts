import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createLogger, type ListedObject } from "@crawl-automation/platform";
import { buildJournalPrune } from "./journal-prune-parts.js";
import { WorkerJournalPruneSchema } from "./journal-prune-settings.js";
import type { CoreParts } from "./core-parts.js";

const KEY = "v3/dtc-html/catalog-a-1/original.html";
const TEXT = "<html>a</html>";

async function journalWithOldCopy() {
  const root = await mkdtemp(join(tmpdir(), "worker-journal-prune-"));
  const path = join(root, KEY);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, TEXT);
  const old = new Date(Date.now() - 6 * 3_600_000);
  await utimes(path, old, old);
  return { root, path };
}

const r2 = {
  store: {
    list: async function* (prefix: string): AsyncGenerator<ListedObject> {
      if (KEY.startsWith(`${prefix}/`)) {
        yield {
          key: KEY,
          byteSize: Buffer.byteLength(TEXT),
          etag: createHash("md5").update(TEXT).digest("hex"),
        };
      }
    },
  },
};

function parts(root: string, journalPrune: unknown) {
  return {
    config: {
      storage: { journalRoot: root },
      journalPrune:
        journalPrune === undefined ? undefined : WorkerJournalPruneSchema.parse(journalPrune),
    },
    log: createLogger({ name: "test", level: "fatal" }),
    r2,
  } as unknown as Pick<CoreParts, "config" | "log" | "r2">;
}

/** One scheduled-style run (removeFiles requested); the preview setting decides whether anything goes. */
async function runOnce(root: string, settings: unknown) {
  const service = buildJournalPrune(parts(root, settings));
  if (!service) {
    throw new Error("journal prune not built");
  }
  service.start({ dryRun: false });
  while (service.status().running) {
    await setTimeout(5);
  }
  return service.status();
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

describe("buildJournalPrune", () => {
  it("is null without journalPrune settings", async () => {
    const { root } = await journalWithOldCopy();
    expect(buildJournalPrune(parts(root, undefined))).toBeNull();
  });

  it("previews by default: the copy R2 holds is counted, never removed", async () => {
    const { root, path } = await journalWithOldCopy();
    const status = await runOnce(root, { prefixes: ["v3/dtc-html"] });
    expect(status.lastError).toBeNull();
    expect(status.last).toMatchObject({ removeFiles: false, folders: 1 });
    expect(await exists(path)).toBe(true);
  });

  it("removes the copy R2 holds byte for byte once preview is off", async () => {
    const { root, path } = await journalWithOldCopy();
    const status = await runOnce(root, { prefixes: ["v3/dtc-html"], preview: false });
    expect(status.last).toMatchObject({ removeFiles: true, folders: 1 });
    expect(await exists(path)).toBe(false);
  });

  it("refuses prefixes that are not one journal folder", () => {
    for (const prefixes of [[], ["dtc-html"], ["v3/../x"], ["v3/dtc-html/sub"]]) {
      expect(WorkerJournalPruneSchema.safeParse({ prefixes }).success).toBe(false);
    }
  });
});
