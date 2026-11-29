import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sha256 } from "./integrity.js";
import { LocalObjectStore } from "./local-object-store.js";
import type { ObjectStore } from "./object-store.js";
import { RetainedPublication } from "./retained-publication.js";

class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  async read(key: string) {
    return this.objects.get(key) ?? null;
  }
  async create(key: string, bytes: Uint8Array) {
    if (this.objects.has(key)) {
      return "exists" as const;
    }
    this.objects.set(key, bytes);
    return "created" as const;
  }
}

const signal = () => new AbortController().signal;
const bytes = Buffer.from('{"record":1}');
const key = "v3/product-enrichment/abc/record.json";
const markerKey = `v3/publication-claims/${sha256(Buffer.from(key))}.json`;

async function machine() {
  const root = await mkdtemp(join(tmpdir(), "claims-"));
  const claims = () => readdir(join(root, "v3/publication-claims")).catch(() => []);
  return { local: await LocalObjectStore.open(root), claims };
}

describe("publication markers leave this machine once R2 holds the object (owner 2026-11-29)", () => {
  it("removes the marker, staging link included, after a verified publication", async () => {
    const { local, claims } = await machine();
    const remote = new MemoryStore();
    await new RetainedPublication(local, remote).publish(key, bytes, "application/json", signal());
    expect(remote.objects.get(key)).toEqual(bytes);
    expect(remote.objects.has(markerKey)).toBe(true);
    expect(await claims()).toEqual([]);
    expect(await local.read(key, 1024, signal())).toEqual(bytes);
  });

  it("keeps the marker while the object is not in R2, and removes it once a retry lands", async () => {
    const { local, claims } = await machine();
    const remote = new MemoryStore();
    const flaky = { read: remote.read.bind(remote), create: vi.fn(remote.create.bind(remote)) };
    flaky.create.mockImplementation(async (target: string, value: Uint8Array) => {
      if (target === key && flaky.create.mock.calls.length === 2) {
        throw new Error("R2 500");
      }
      return remote.create(target, value);
    });
    const publication = new RetainedPublication(local, flaky);
    await expect(publication.publish(key, bytes, "application/json", signal())).rejects.toThrow(
      "ARTIFACT.UPLOAD_UNKNOWN",
    );
    expect(await claims()).toEqual([markerKey.split("/").at(-1)]);
    await publication.publish(key, bytes, "application/json", signal());
    expect(await claims()).toEqual([]);
  });

  it("removes a leftover marker when R2 already holds the object", async () => {
    const { local, claims } = await machine();
    const marker = Buffer.from(JSON.stringify({ key, sha256: sha256(bytes), nonce: "old" }));
    await local.create(markerKey, marker, "application/json", signal());
    const remote = new MemoryStore();
    remote.objects.set(key, bytes);
    await new RetainedPublication(local, remote).publish(key, bytes, "application/json", signal());
    // The old staging link of a marker written before this change stays for the one-off cleanup.
    expect((await claims()).filter((name) => !name.startsWith(".pending-"))).toEqual([]);
  });

  it("succeeds when another attempt here published the same bytes and removed its marker meanwhile", async () => {
    const { local, claims } = await machine();
    const remote = new MemoryStore();
    await new RetainedPublication(local, remote).publish(key, bytes, "application/json", signal());
    // This attempt looked before the other one finished: R2 had no object yet, so it claims and meets the other
    // attempt's shared marker.
    const stale = { read: vi.fn(remote.read.bind(remote)), create: remote.create.bind(remote) };
    stale.read.mockResolvedValueOnce(null);
    await new RetainedPublication(local, stale).publish(key, bytes, "application/json", signal());
    expect(await claims()).toEqual([]);
    // Without the object in R2 the same conflict stays an unknown publication.
    const empty = new MemoryStore();
    empty.objects.set(markerKey, remote.objects.get(markerKey) as Uint8Array);
    await expect(
      new RetainedPublication(local, empty).publish(key, bytes, "application/json", signal()),
    ).rejects.toThrow("ARTIFACT.UPLOAD_UNKNOWN");
  });
});
