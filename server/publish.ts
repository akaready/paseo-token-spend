import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { createHash } from "node:crypto";
import { allPages, encodeSnapshot, SNAPSHOT_KEY } from "../shared/snapshot";
import type { SpendSettings } from "../shared/spend";
import { buildRaw } from "./report";
import { scanStatus } from "./scan";

type Paseo = PluginHandlerContext["paseo"];

const EVERY_MS = 5 * 60_000;

let paseo: Paseo | null = null;
let lastAt = 0;
let lastHash = "";
let carrier: string | null = null;
let running = false;
let logged = false;

/**
 * Keeps this host's snapshot on one of its own workspaces, the only place another host's screen can read it from: the
 * oldest workspace, so it stays put; when that workspace goes, the next one takes over and the key is removed from the old.
 * Writes only when the content changed and at most every 5 minutes, and once the first scan is done.
 */
export function publishSnapshot(api: Paseo, settings: () => Promise<SpendSettings>): void {
  paseo = api;
  const status = scanStatus();
  if (running || status.scanning || status.lastScanAt === 0 || Date.now() - lastAt < EVERY_MS) return;
  running = true;
  void (async () => {
    try {
      const snapshot = encodeSnapshot(await buildRaw(await settings()));
      // What a reader needs does not include when it was taken or when the quota was last read.
      const hash = createHash("md5").update(JSON.stringify({ ...snapshot, t: 0, q: snapshot.q.map(([a, b, c]) => [a, b, c]) })).digest("hex");
      const entries = await allPages((page) => api.workspaces.list({ page }));
      const oldest = [...entries]
        .filter((workspace) => !workspace.archivingAt)
        .sort((a, b) => (a.createdAt ?? "9").localeCompare(b.createdAt ?? "9") || a.id.localeCompare(b.id))[0];
      if (!oldest) return;
      for (const workspace of entries) if (workspace.id !== oldest.id && workspace.metadata?.[SNAPSHOT_KEY] !== undefined) await api.workspaces.ref(workspace).setMetadata({ [SNAPSHOT_KEY]: null });
      if (hash !== lastHash || carrier !== oldest.id || oldest.metadata?.[SNAPSHOT_KEY] === undefined) {
        await api.workspaces.ref(oldest).setMetadata({ [SNAPSHOT_KEY]: snapshot });
        lastHash = hash;
        carrier = oldest.id;
      }
      lastAt = Date.now();
    } catch (error) {
      // A host without workspace metadata rejects the write; one line in the log is enough.
      if (!logged) console.log("Spend could not publish its snapshot to a workspace; other hosts will not count this one", error);
      logged = true;
      lastAt = Date.now();
    } finally {
      running = false;
    }
  })();
}

/** Publishes again from the last host API seen, for the timer. */
export function republish(settings: () => Promise<SpendSettings>) {
  if (paseo) publishSnapshot(paseo, settings);
}
