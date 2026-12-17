import { execCommand } from "@getpaseo/plugin/server";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { PROVIDERS, type Provider } from "../shared/spend";
import { dollars, loadRates } from "./rates";
import { eachHour, scanStatus } from "./scan";

const LIVE_MS = 5 * 60_000;
const READING_GAP_MS = 10 * 60_000;
const MAX_READINGS = 400;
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

export const planLabels = () => ({ ...labels });
export const liveReadings = () => live;
export const storedReadings = () => readings;
