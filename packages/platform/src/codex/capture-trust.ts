import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** `[projects."<cwd>"]` as Codex writes it (a TOML basic string). */
function projectHeader(cwd: string): string {
  return `[projects.${JSON.stringify(cwd)}]`;
}

/**
 * The config without this workspace's trust table. Only a table holding nothing but `trust_level` is removed; any
 * other content (a person's own settings for that path) keeps the whole file unchanged.
 */
export function withoutWorkspaceTrust(config: string, cwd: string): string | null {
  const lines = config.split(/(?<=\n)/);
  const start = lines.findIndex((line) => line.trim() === projectHeader(cwd));
  if (start === -1) {
    return null;
  }
  const next = lines.findIndex((line, index) => index > start && line.startsWith("["));
  const end = next === -1 ? lines.length : next;
  const body = lines.slice(start + 1, end).map((line) => line.trim());
  if (!body.every((line) => !line || /^trust_level\s*=\s*"[a-z]+"$/.test(line))) {
    return null;
  }
  return [...lines.slice(0, start), ...lines.slice(end)].join("");
}

/**
 * Owner 2026-12-04 (KAN-311): `codex exec --approve-for-me` records every capture workspace as a trusted project in
 * the shared `config.toml`. One workspace per product grew it to 6,383 tables (1 MB); Codex's `config/read` answer
 * then passed the 2 MB line limit and every app-server call on that machine failed TEXT.CODEX_OUTPUT_LIMIT. Each
 * capture removes its own workspace's table when it ends (atomic replace, same file mode). Best effort: a failure here
 * never changes the capture's outcome.
 */
export async function forgetCaptureTrust(codexHome: string, cwd: string): Promise<void> {
  const file = join(codexHome, "config.toml");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (await replaceOnce(file, cwd)) {
        return;
      }
    } catch {
      return; // Codex owns this file; an entry left behind is only one table.
    }
  }
}

/** True when done (removed or nothing to remove); false when another process changed the file meanwhile. */
async function replaceOnce(file: string, cwd: string): Promise<boolean> {
  const before = await readFile(file, "utf8");
  const after = withoutWorkspaceTrust(before, cwd);
  if (after === null) {
    return true;
  }
  const { mode } = await stat(file);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, after, { flag: "wx", mode: mode & 0o777 });
  if ((await readFile(file, "utf8")) !== before) {
    await unlink(temporary);
    return false;
  }
  await rename(temporary, file);
  return true;
}
