import { egoErrors } from "./ego-errors.js";
import { executeEgoScript } from "./ego-output.js";
import { EGO_MARKER } from "./ego-script.js";
import type { EgoSettings } from "./ego-settings.js";

function spaceScript(name: string): string {
  return `const params = ${JSON.stringify({ name })};
const emit = value => console.log(${JSON.stringify(EGO_MARKER)} + JSON.stringify(value));
try {
  const task = await taskSpace(params.name);
  emit({ kind: "space", spaceId: task.spaceId, ownership: task.ownership, code: null });
} catch (error) {
  emit({ kind: "space", spaceId: null, ownership: null, code: String(error?.code ?? error?.message ?? error).slice(0, 200) });
}`;
}

/**
 * Owner 2026-10-20: the crawler's task space is found by its name, never by a remembered number. Ego forgets its
 * spaces when it restarts and numbers them anew, so `taskSpace(name)` resumes the crawler's own space with that name or
 * creates exactly one. A name held by the user's space is a hard stop; the crawler never claims it.
 */
export async function resolveEgoSpace(
  settings: EgoSettings,
  name: string,
  signal: AbortSignal,
): Promise<number> {
  const execution = await executeEgoScript(settings, { script: spaceScript(name), signal });
  const space = execution.messages.find((message) => message.kind === "space");
  if (execution.answer.failed || execution.failure || !space) {
    throw egoErrors.create("BROWSER.UNAVAILABLE", {
      cause: execution.failure,
      details: { name },
    });
  }
  if (space.ownership !== "agent" || space.spaceId === null) {
    const code =
      space.code?.includes("NAME_IN_USE") || space.ownership
        ? "BROWSER.USER_CONTROL"
        : "BROWSER.UNAVAILABLE";
    throw egoErrors.create(code, {
      details: { name, ownership: space.ownership, reason: space.code },
    });
  }
  return space.spaceId;
}

function spaceGoneScript(): string {
  return `const emit = value => console.log(${JSON.stringify(EGO_MARKER)} + JSON.stringify(value));
const spaces = await listTaskSpaces();
const agentTargets = [];
for (const space of spaces) {
  if (space.ownership !== "agent") continue;
  const tabs = await (await taskSpace(space.id ?? space.spaceId)).tabs();
  agentTargets.push(...tabs.map(tab => tab.targetId));
}
emit({ kind: "spaces", spaceIds: spaces.map(space => space.id ?? space.spaceId), agentTargets });`;
}

/**
 * KAN-311 (owner 2026-12-05): a round's task space can be ended and removed by Ego while the crawler still holds its
 * permit (Server 二 spaces 5 and 2, 2026-12-04); the removed space's pages go with it, so closing them by that space's
 * number can never be confirmed. Proof only when the recorded space is no longer listed and none of the round's pages
 * is in any of the crawler's own spaces. Read-only: never opens, closes, claims or takes over a space.
 */
export async function egoSpaceGone(
  settings: EgoSettings,
  round: { taskSpaceId: number; targetIds: readonly string[] },
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const execution = await executeEgoScript(settings, { script: spaceGoneScript(), signal });
  const listed = execution.messages.find((message) => message.kind === "spaces");
  if (execution.answer.failed || execution.failure || !listed) {
    return null;
  }
  const { taskSpaceId, targetIds } = round;
  if (
    listed.spaceIds.includes(taskSpaceId) ||
    targetIds.some((targetId) => listed.agentTargets.includes(targetId))
  ) {
    return null;
  }
  return {
    kind: "browser-space-gone",
    taskSpaceId,
    targetIds,
    listedSpaces: listed.spaceIds,
    observedAt: new Date().toISOString(),
  };
}
