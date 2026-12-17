import { execCommand } from "@getpaseo/plugin/server";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { PROVIDERS, type Provider } from "../shared/spend";
import { dollars, loadRates } from "./rates";
import { eachHour, localDay, scanStatus } from "./scan";

const LIVE_MS = 5 * 60_000;
const READING_GAP_MS = 10 * 60_000;
const MAX_READINGS = 400;
const MIN_PCT = 10;
const HALF_LIFE_DAYS = 14;
const DAY_MS = 86_400_000;
const CLI = ["paseo", join(homedir(), ".local/bin/paseo"), "/usr/local/bin/paseo", "/opt/homebrew/bin/paseo"];

/** One look at a provider's weekly quota: how much of it was used, and what that usage was worth at API rates. */
export interface Reading {
  at: number;
  provider: Provider;
  windowStart: number;
  usedPct: number;
  weighted: number;
}

interface Live {
  usedPct: number;
  windowStart: number;
  weighted: number;
  fetchedAt: number;
}

let readings: Reading[] = [];
let labels: Partial<Record<Provider, string>> = {};
let live: Partial<Record<Provider, Live>> = {};
let loaded = false;
let lastFetch = 0;
let fetching: Promise<void> | null = null;
let cli: string | null = null;
let warned = false;

const file = () => join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "plugin-data", "token-spend", "readings.json");

async function load() {
  if (loaded) return;
  loaded = true;
  try {
    const saved = JSON.parse(await readFile(file(), "utf8")) as { readings?: Reading[]; labels?: typeof labels };
    readings = saved.readings ?? [];
    labels = saved.labels ?? {};
  } catch {
    // no readings yet
  }
}

async function save() {
  await mkdir(join(file(), ".."), { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ labels, readings: readings.slice(-MAX_READINGS) }));
  await rename(tmp, file());
}

/** What a provider's usage from `startMs` on was worth at API rates, in dollars. */
export async function weightedSince(provider: Provider, startMs: number, endMs = Infinity): Promise<number> {
  await loadRates();
  let sum = 0;
  for (const row of eachHour()) if (row.provider === provider && row.startMs >= startMs && row.startMs < endMs) sum += dollars(provider, row.model, row.tokens);
  return sum;
}

interface UsageReport {
  sourceId?: string;
  report?: { planLabel?: string; windows?: { id?: string; usedPct?: number; resetsAt?: string; durationSeconds?: number }[] };
}

async function runCli(): Promise<UsageReport[] | null> {
  for (const command of cli ? [cli] : CLI) {
    try {
      const { stdout } = await execCommand(command, ["usage", "--json"], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
      const parsed = JSON.parse(stdout) as unknown;
      if (Array.isArray(parsed)) {
        cli = command;
        return parsed as UsageReport[];
      }
    } catch {
      // try the next place the CLI may live
    }
  }
  cli = null;
  return null;
}

async function fetchLive() {
  await load();
  const reports = await runCli();
  lastFetch = Date.now();
  if (!reports) {
    if (!warned) console.log("Spend could not run `paseo usage`; dollars are shares of each plan until it can");
    warned = true;
    return;
  }
  const now = Date.now();
  for (const provider of PROVIDERS) {
    const entry = reports.find((item) => item.sourceId === provider);
    const weekly = entry?.report?.windows?.find((window) => window.id === "weekly");
    if (!entry || !weekly || typeof weekly.usedPct !== "number" || !weekly.resetsAt || !weekly.durationSeconds) continue;
    if (entry.report?.planLabel) labels[provider] = entry.report.planLabel;
    const windowStart = Date.parse(weekly.resetsAt) - weekly.durationSeconds * 1000;
    if (Number.isNaN(windowStart)) continue;
    const weighted = await weightedSince(provider, windowStart);
    live[provider] = { usedPct: weekly.usedPct, windowStart, weighted, fetchedAt: now };
    // A reading is only worth keeping when every transcript is counted, and when the quota moved.
    const last = [...readings].reverse().find((reading) => reading.provider === provider);
    const moved = !last || last.windowStart !== windowStart || last.usedPct !== weekly.usedPct;
    if (!scanStatus().scanning && scanStatus().lastScanAt > 0 && weekly.usedPct > 0 && moved && (!last || now - last.at >= READING_GAP_MS)) {
      readings.push({ at: now, provider, windowStart, usedPct: weekly.usedPct, weighted });
    }
  }
  await save().catch(() => {});
}

/** Reads the live quota in the background unless it was read in the last 5 minutes. */
export function refreshQuota(force = false): Promise<void> {
  if (fetching) return fetching;
  if (!force && Date.now() - lastFetch < LIVE_MS) return Promise.resolve();
  fetching = fetchLive()
    .catch((error) => console.error("Spend could not read the quota", error))
    .finally(() => {
      fetching = null;
    });
  return fetching;
}

export async function loadQuota() {
  await load();
}

export const planLabel = (provider: Provider) => labels[provider] ?? null;
export const liveReading = (provider: Provider) => live[provider] ?? null;

const median = (values: { value: number; weight: number }[]) => {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, item) => sum + item.weight, 0);
  let run = 0;
  for (const item of sorted) {
    run += item.weight;
    if (run >= total / 2) return item.value;
  }
  return sorted[sorted.length - 1]!.value;
};

const capacityOf = (reading: { usedPct: number; weighted: number }) => (reading.weighted / reading.usedPct) * 100;

export interface Capacity {
  /** What a full week of this provider's quota is worth at API rates, or null with nothing to go on. */
  weekly: number | null;
  lowConfidence: boolean;
}

/** The weekly capacity in weighted dollars, from the readings of 10% and up, recent ones counting more. */
export function capacity(provider: Provider, now = Date.now()): Capacity {
  const mine = readings.filter((reading) => reading.provider === provider && reading.weighted > 0);
  const strong = mine.filter((reading) => reading.usedPct >= MIN_PCT);
  if (strong.length > 0) {
    return { weekly: median(strong.map((reading) => ({ value: capacityOf(reading), weight: 0.5 ** ((now - reading.at) / DAY_MS / HALF_LIFE_DAYS) }))), lowConfidence: false };
  }
  const latest = mine[mine.length - 1];
  return latest ? { weekly: capacityOf(latest), lowConfidence: true } : { weekly: null, lowConfidence: false };
}

/** Readings (and the live one) whose quota window began in a period, as capacity in weekly weighted dollars. */
export function measuredIn(provider: Provider, from: string, to: string): { weekly: number | null; measured: boolean } {
  const inside = (windowStart: number) => localDay(windowStart) >= from && localDay(windowStart) <= to;
  const stored = readings.filter((reading) => reading.provider === provider && inside(reading.windowStart));
  const current = live[provider];
  const measured = stored.length > 0 || Boolean(current && inside(current.windowStart));
  const strong = stored.filter((reading) => reading.usedPct >= MIN_PCT && reading.weighted > 0);
  return { weekly: strong.length > 0 ? median(strong.map((reading) => ({ value: capacityOf(reading), weight: 1 }))) : null, measured };
}
