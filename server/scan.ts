import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider } from "../shared/spend";
import type { Tokens } from "./rates";

/** Bumping this makes the next start scan every transcript again. */
const VERSION = 1;
const FRESH_MS = 30_000;
const CHECKPOINT_MS = 60_000;
const HOUR_MS = 3_600_000;

interface FileState {
  size: number;
  mtimeMs: number;
  /** Bytes read so far, always the end of a complete line. */
  offset: number;
  /** Codex only: the folder, model and running total the next lines continue from. */
  cwd?: string;
  model?: string;
  lastTotal?: number;
}

export interface ScanStatus {
  scanning: boolean;
  filesDone: number;
  filesTotal: number;
  lastScanAt: number;
}

/** Tokens per `day|provider|model|cwd`. */
const buckets = new Map<string, Tokens>();
/** Tokens per `hour|provider|model`, where an hour is `floor(ms / 3600000)`: what a quota window is measured against. */
const hours = new Map<string, Tokens>();
/** Claude replies already counted, by a 48 bit hash of `message.id`, and the output tokens counted for each. */
const seen = new Map<number, number>();
let files: Record<string, FileState> = {};
let messages = 0;
const status: ScanStatus = { scanning: false, filesDone: 0, filesTotal: 0, lastScanAt: 0 };
let loaded = false;
let running: Promise<void> | null = null;

const dataDir = () => join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "plugin-data", "token-spend");

/** The local calendar day of a time, as YYYY-MM-DD. */
export function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export const scanStatus = (): ScanStatus => ({ ...status });
export const scanStats = () => ({ messages, files: Object.keys(files).length, seen: seen.size, buckets: buckets.size });

/** Every bucket as day, provider, model and working directory. */
export function* eachBucket(): Generator<{ day: string; provider: Provider; model: string; cwd: string; tokens: Tokens }> {
  for (const [key, tokens] of buckets) {
    const a = key.indexOf("|");
    const b = key.indexOf("|", a + 1);
    const c = key.indexOf("|", b + 1);
    yield { day: key.slice(0, a), provider: key.slice(a + 1, b) as Provider, model: key.slice(b + 1, c), cwd: key.slice(c + 1), tokens };
  }
}

/** Every hourly bucket as the hour's start in ms, provider, model. */
export function* eachHour(): Generator<{ startMs: number; provider: Provider; model: string; tokens: Tokens }> {
  for (const [key, tokens] of hours) {
    const [hour, provider, model] = key.split("|") as [string, Provider, string];
    yield { startMs: Number(hour) * HOUR_MS, provider, model, tokens };
  }
}

function add(map: Map<string, Tokens>, key: string, tokens: Tokens) {
  const row = map.get(key);
  if (row) for (let at = 0; at < 5; at++) row[at]! += tokens[at]!;
  else map.set(key, [...tokens] as Tokens);
}

function count(ts: number, provider: Provider, model: string, cwd: string, tokens: Tokens) {
  add(buckets, `${localDay(ts)}|${provider}|${model}|${cwd}`, tokens);
  add(hours, `${Math.floor(ts / HOUR_MS)}|${provider}|${model}`, tokens);
}

const hashOf = (id: string) => createHash("md5").update(id).digest().readUIntBE(0, 6);
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const USAGE = Buffer.from('"usage"');
const CODEX_LINE = [Buffer.from('"token_count"'), Buffer.from('"turn_context"'), Buffer.from('"session_meta"')];

interface ClaudeLine {
  type?: string;
  cwd?: string;
  timestamp?: string;
  message?: {
    id?: string;
    model?: string;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
    };
  };
}

function claudeLine(line: Buffer) {
  if (!line.includes(USAGE)) return;
  let parsed: ClaudeLine;
  try {
    parsed = JSON.parse(line.toString("utf8")) as ClaudeLine;
  } catch {
    return;
  }
  const message = parsed.message;
  const usage = message?.usage;
  const ts = Date.parse(parsed.timestamp ?? "");
  if (parsed.type !== "assistant" || !usage || Number.isNaN(ts) || !message?.model || message.model === "<synthetic>") return;
  const created = num(usage.cache_creation_input_tokens);
  const long = num(usage.cache_creation?.ephemeral_1h_input_tokens);
  const short = usage.cache_creation?.ephemeral_5m_input_tokens !== undefined ? num(usage.cache_creation.ephemeral_5m_input_tokens) : Math.max(0, created - long);
  const tokens: Tokens = [num(usage.input_tokens), num(usage.cache_read_input_tokens), short, long, num(usage.output_tokens)];
  if (message.id) {
    // One reply is written as several lines with a growing output, and resumed chats copy lines into other files.
    const key = hashOf(message.id);
    const before = seen.get(key);
    if (before !== undefined) {
      if (tokens[4] > before) {
        seen.set(key, tokens[4]);
        count(ts, "claude", message.model, parsed.cwd ?? "", [0, 0, 0, 0, tokens[4] - before]);
      }
      return;
    }
    seen.set(key, tokens[4]);
  }
  messages++;
  count(ts, "claude", message.model, parsed.cwd ?? "", tokens);
}

interface CodexLine {
  timestamp?: string;
  type?: string;
  payload?: {
    type?: string;
    cwd?: string;
    model?: string;
    info?: {
      total_token_usage?: { total_tokens?: number };
      last_token_usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number };
    } | null;
  };
}

function codexLine(line: Buffer, state: FileState) {
  if (!CODEX_LINE.some((marker) => line.includes(marker))) return;
  let parsed: CodexLine;
  try {
    parsed = JSON.parse(line.toString("utf8")) as CodexLine;
  } catch {
    return;
  }
  const payload = parsed.payload;
  if (!payload) return;
  if (parsed.type === "session_meta" || parsed.type === "turn_context") {
    if (payload.cwd) state.cwd = payload.cwd;
    if (parsed.type === "turn_context" && payload.model) state.model = payload.model;
    return;
  }
  if (parsed.type !== "event_msg" || payload.type !== "token_count" || !payload.info) return;
  const total = payload.info.total_token_usage?.total_tokens;
  if (total !== undefined && total === state.lastTotal) return;
  state.lastTotal = total;
  const last = payload.info.last_token_usage;
  const ts = Date.parse(parsed.timestamp ?? "");
  if (!last || Number.isNaN(ts)) return;
  const cached = num(last.cached_input_tokens);
  messages++;
  count(ts, "codex", state.model ?? "gpt-5", state.cwd ?? "", [Math.max(0, num(last.input_tokens) - cached), cached, 0, 0, num(last.output_tokens)]);
}

/** Calls `onLine` for each complete line from `from`, a chunk at a time, and returns the offset after the last one. */
async function readLines(path: string, from: number, onLine: (line: Buffer) => void): Promise<number> {
  let consumed = from;
  let rest: Buffer | null = null;
  try {
    for await (const chunk of createReadStream(path, { start: from, highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
      const buffer: Buffer = rest ? Buffer.concat([rest, chunk]) : chunk;
      let start = 0;
      for (let end = buffer.indexOf(10, start); end !== -1; end = buffer.indexOf(10, start)) {
        onLine(buffer.subarray(start, end));
        start = end + 1;
      }
      consumed += start;
      rest = start < buffer.length ? buffer.subarray(start) : null;
    }
  } catch {
    // a file that vanished or cannot be read is picked up again next scan
  }
  return consumed;
}

async function listJsonl(root: string): Promise<string[]> {
  const found: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.name.endsWith(".jsonl")) found.push(path);
    }
  }
  return found;
}

function reset() {
  buckets.clear();
  hours.clear();
  seen.clear();
  files = {};
  messages = 0;
}

async function save() {
  const dir = dataDir();
  await mkdir(dir, { recursive: true });
  const flat: number[] = [];
  for (const [key, output] of seen) flat.push(key, output);
  const body = JSON.stringify({ version: VERSION, files, buckets: [...buckets], hours: [...hours], seen: flat, messages });
  const tmp = join(dir, `state.json.${process.pid}.tmp`);
  await writeFile(tmp, body);
  await rename(tmp, join(dir, "state.json"));
}

async function load() {
  if (loaded) return;
  loaded = true;
  try {
    const saved = JSON.parse(await readFile(join(dataDir(), "state.json"), "utf8")) as {
      version: number;
      files: Record<string, FileState>;
      buckets: [string, Tokens][];
      hours: [string, Tokens][];
      seen: number[];
      messages: number;
    };
    if (saved.version !== VERSION) return;
    files = saved.files;
    for (const [key, tokens] of saved.buckets) buckets.set(key, tokens);
    for (const [key, tokens] of saved.hours) hours.set(key, tokens);
    for (let at = 0; at + 1 < saved.seen.length; at += 2) seen.set(saved.seen[at]!, saved.seen[at + 1]!);
    messages = saved.messages;
  } catch {
    reset();
  }
}

const roots = () => {
  const claude = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  const codex = process.env.CODEX_HOME ?? join(homedir(), ".codex");
  return { claude: [claude], codex: [join(codex, "sessions"), join(codex, "archived_sessions")] };
};

/** One pass over every transcript; returns false when a file shrank and everything was dropped to be read again. */
async function pass(): Promise<boolean> {
  const where = roots();
  const [claudeFiles, codexFiles] = await Promise.all([
    Promise.all(where.claude.map(listJsonl)).then((lists) => lists.flat()),
    Promise.all(where.codex.map(listJsonl)).then((lists) => lists.flat()),
  ]);
  const all: [string, Provider][] = [...claudeFiles.map((path): [string, Provider] => [path, "claude"]), ...codexFiles.map((path): [string, Provider] => [path, "codex"])];
  status.filesDone = 0;
  status.filesTotal = all.length;
  let checkpoint = Date.now();
  for (const [path, provider] of all) {
    const info = await stat(path).catch(() => null);
    if (info?.isFile()) {
      const known = files[path];
      if (known && info.size < known.offset) {
        // an append-only file got shorter: its old lines are unaccounted for, so start over
        reset();
        return false;
      }
      if (!known || known.size !== info.size || known.mtimeMs !== info.mtimeMs) {
        const state: FileState = known ?? { size: 0, mtimeMs: 0, offset: 0 };
        state.offset = await readLines(path, state.offset, provider === "claude" ? claudeLine : (line) => codexLine(line, state));
        state.size = info.size;
        state.mtimeMs = info.mtimeMs;
        files[path] = state;
      }
    }
    status.filesDone++;
    if (status.filesDone % 25 === 0) await new Promise((resolve) => setImmediate(resolve));
    if (Date.now() - checkpoint > CHECKPOINT_MS) {
      await save().catch(() => {});
      checkpoint = Date.now();
    }
  }
  return true;
}

async function run() {
  await load();
  status.scanning = true;
  try {
    if (!(await pass())) await pass();
    await save().catch((error) => console.error("Spend could not save its scan", error));
  } catch (error) {
    console.error("Spend scan failed", error);
  } finally {
    status.scanning = false;
    status.lastScanAt = Date.now();
  }
}

/** Starts a scan unless one is running. Resolves when it ends. */
export function scanNow(): Promise<void> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

/** Starts a scan in the background when the last one ended more than 30 seconds ago. */
export function scanIfStale(force = false): void {
  if (running || (!force && Date.now() - status.lastScanAt < FRESH_MS)) return;
  void scanNow();
}
