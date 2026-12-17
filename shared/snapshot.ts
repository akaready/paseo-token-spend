import { z } from "zod";
import { PROVIDERS, type Provider, type Raw } from "./spend";

/** The key a host stores its snapshot under on one of its workspaces. */
export const SNAPSHOT_KEY = "token-spend.snapshot";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const EPOCH = Date.UTC(2020, 0, 1);
/** How far back the hourly usage goes: enough for the weekly quota windows the live and recent readings look at. */
const HOURS_BACK = 21 * 24;
/** How far back the daily usage per project goes: six months of history, and a billing cycle's start. */
const DAYS_BACK = 190;
const MAX_READINGS = 120;

/**
 * A host's raw data, small enough to ride along on a workspace: money in whole cents, arrays instead of objects, each
 * project's key once, and no workspace detail. Every field is a JSON number, string or array.
 */
export const snapshotSchema = z.object({
  v: z.literal(1),
  /** The host's random id. */
  h: z.string(),
  /** When it was taken, in ms. */
  t: z.number(),
  /** Plan labels, Claude then Codex; "" for none. */
  l: z.tuple([z.string(), z.string()]),
  /** Live quota: provider index, used percent, window start, read at. */
  q: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])),
  /** Readings: at, provider index, window start, used percent, this host's usage in the window in cents. */
  r: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])),
  /** Hourly usage in cents per provider: the first hour's number, then Claude's and Codex's cents for each hour from it. */
  o: z.tuple([z.number(), z.array(z.number()), z.array(z.number())]),
  /** Projects: key, name, project id ("" for none), and rows of day number (days since 2020-01-01), provider index, cents, tokens. */
  p: z.array(z.tuple([z.string(), z.string(), z.string(), z.array(z.tuple([z.number(), z.number(), z.number(), z.number()]))])),
});
export type Snapshot = z.output<typeof snapshotSchema>;

const cents = (dollars: number) => Math.round(dollars * 100);
const dayNumber = (day: string) => Math.round((Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) - EPOCH) / DAY_MS);
const dayOf = (number: number) => new Date(EPOCH + number * DAY_MS).toISOString().slice(0, 10);
const providerAt = (index: number): Provider => PROVIDERS[index] ?? "claude";

export function encodeSnapshot(raw: Raw, now = Date.now()): Snapshot {
  const first = Math.floor(now / HOUR_MS) - HOURS_BACK;
  const hours: [number[], number[]] = [new Array<number>(HOURS_BACK + 1).fill(0), new Array<number>(HOURS_BACK + 1).fill(0)];
  PROVIDERS.forEach((provider, at) => {
    for (const [hour, weighted] of raw.hours[provider]) if (hour >= first && hour - first <= HOURS_BACK) hours[at]![hour - first] = cents(weighted);
  });
  const oldest = now - DAYS_BACK * DAY_MS;
  const projects: Snapshot["p"] = [];
  for (const project of raw.projects) {
    const merged = new Map<string, [number, number, number, number]>();
    for (const workspace of project.workspaces) {
      for (const [day, provider, weighted, tokens] of workspace.rows) {
        const number = dayNumber(day);
        if (EPOCH + number * DAY_MS < oldest) continue;
        const key = `${number}|${provider}`;
        const row = merged.get(key) ?? [number, PROVIDERS.indexOf(provider), 0, 0];
        merged.set(key, row);
        row[2] += weighted * 100;
        row[3] += tokens;
      }
    }
    const rows = [...merged.values()].map((row): [number, number, number, number] => [row[0], row[1], Math.round(row[2]), Math.round(row[3])]);
    if (rows.length > 0) projects.push([project.key, project.name, project.projectId ?? "", rows]);
  }
  return {
    v: 1,
    h: raw.hostId,
    t: now,
    l: [raw.labels.claude ?? "", raw.labels.codex ?? ""],
    q: raw.live.map((reading) => [PROVIDERS.indexOf(reading.provider), reading.usedPct, reading.windowStart, reading.fetchedAt]),
    r: raw.readings
      .filter((reading) => reading.at >= oldest)
      .slice(-MAX_READINGS)
      .map((reading) => [reading.at, PROVIDERS.indexOf(reading.provider), reading.windowStart, reading.usedPct, cents(reading.weighted)]),
    o: [first, hours[0], hours[1]],
    p: projects,
  };
}

/** A snapshot as the raw data of the host that took it, with its projects as single hidden workspaces. */
export function decodeSnapshot(snapshot: Snapshot, settings: Raw["settings"]): Raw {
  return {
    version: 1,
    hostId: snapshot.h,
    settings,
    scan: { scanning: false, filesDone: 0, filesTotal: 0, lastScanAt: snapshot.t },
    hours: {
      claude: snapshot.o[1].flatMap((value, at): [number, number][] => (value ? [[snapshot.o[0] + at, value / 100]] : [])),
      codex: snapshot.o[2].flatMap((value, at): [number, number][] => (value ? [[snapshot.o[0] + at, value / 100]] : [])),
    },
    hoursFrom: snapshot.o[0] * HOUR_MS,
    labels: { claude: snapshot.l[0] || undefined, codex: snapshot.l[1] || undefined },
    live: snapshot.q.map(([provider, usedPct, windowStart, fetchedAt]) => ({ provider: providerAt(provider), usedPct, windowStart, fetchedAt })),
    readings: snapshot.r.map(([at, provider, windowStart, usedPct, weighted]) => ({ at, provider: providerAt(provider), windowStart, usedPct, weighted: weighted / 100 })),
    projects: snapshot.p.map(([key, name, projectId, rows]) => ({
      key,
      projectId: projectId || null,
      name,
      workspaces: [
        {
          workspaceId: null,
          name: "Other",
          branch: null,
          archived: false,
          hidden: true,
          rows: rows.map(([day, provider, weighted, tokens]): Raw["projects"][number]["workspaces"][number]["rows"][number] => [dayOf(day), providerAt(provider), weighted / 100, tokens]),
        },
      ],
    })),
  };
}

/** Every entry of a paged list, up to 20 pages. */
export async function allPages<Entry>(list: (page: { limit: number; cursor?: string }) => Promise<{ entries: Entry[]; pageInfo: { nextCursor: string | null; hasMore: boolean } }>): Promise<Entry[]> {
  const found: Entry[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await list({ limit: 200, ...(cursor ? { cursor } : {}) });
    found.push(...result.entries);
    if (!result.pageInfo.hasMore || !result.pageInfo.nextCursor) break;
    cursor = result.pageInfo.nextCursor;
  }
  return found;
}

/**
 * This host's own raw data plus what every other host published: `snapshots` has one entry per other host, null for a
 * host that could not be counted. A snapshot of this host itself, reached by another route, is not counted twice.
 */
export function mergeHosts(own: Raw, snapshots: readonly (Snapshot | null)[]): { raws: Raw[]; partial: boolean } {
  const raws = [own];
  let partial = false;
  for (const snapshot of snapshots) {
    if (!snapshot) partial = true;
    else if (snapshot.h !== own.hostId) raws.push(decodeSnapshot(snapshot, own.settings));
  }
  return { raws, partial };
}
