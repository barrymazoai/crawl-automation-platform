import {
  assertCaptureGate,
  CHANNEL_IDS,
  KNOWN_RESOURCE_KINDS,
  resourceKindOf,
  type CaptureMode,
  type ChannelId,
  type ResourceKinds,
} from "@crawl-automation/channels-core";
import type { ResourceGate } from "@crawl-automation/v3-contracts";
import { channelRegistry } from "./channel-registry.js";

/** Checks every configured capture gate against its registered adapter before the API starts. */
export function checkApiResources(
  channels: Partial<
    Record<
      ChannelId,
      {
        resources: ResourceGate;
        captureResources?: Partial<Record<CaptureMode, ResourceGate>> | undefined;
      }
    >
  >,
  resourceKinds: ResourceKinds,
): void {
  const registry = channelRegistry();
  const kindOf = resourceKindOf({ ...KNOWN_RESOURCE_KINDS, ...resourceKinds });
  for (const channel of CHANNEL_IDS) {
    const resources = channels[channel]?.resources;
    if (resources !== undefined) {
      const adapter = registry.get(channel);
      // A pool member is the capture's lane too (CRAWLV3-212: DTC products take one of three Ego spaces).
      const pool = (resources.pools?.["captureProduct"] ?? []).map((resourceId) => ({
        resourceId,
      }));
      const needs = [...(resources.activities["captureProduct"] ?? []), ...pool];
      assertCaptureGate(adapter.captureModes, needs, kindOf);
    }
    checkModeResources(channels[channel]?.captureResources, kindOf);
  }
}

/** A capture mode's own permits (KAN-311) must hold that mode's lane. */
function checkModeResources(
  gates: Partial<Record<CaptureMode, ResourceGate>> | undefined,
  kindOf: ReturnType<typeof resourceKindOf>,
): void {
  for (const [mode, gate] of Object.entries(gates ?? {})) {
    assertCaptureGate([mode as CaptureMode], gate.activities["captureProduct"] ?? [], kindOf);
  }
}
