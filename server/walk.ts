import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider } from "../shared/spend";

/** One provider's transcripts for one local day, grouped by the folder or working directory they belong to. */
export interface Usage {
  day: string;
  provider: Provider;
  /** Claude: the project folder's name (a working directory with `/` and `.` turned to `-`). Codex: the encoded working directory, "" when unknown. */
  key: string;
  bytes: number;
}

const WALK_TTL_MS = 30_000;
const STAT_BATCH = 64;
/** How much of a Codex transcript's first line is read to find its working directory. */
const HEAD_BYTES = 16 * 1024;

/** A working directory as Claude Code names its folder under projects/. */
export const encodeCwd = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");

/** The local calendar day of a time, as YYYY-MM-DD. */
export function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Every .jsonl file under `root`, found with readdir alone. */
async function listJsonl(root: string): Promise<string[]> {
  const files: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.name.endsWith(".jsonl")) files.push(path);
    }
  }
  return files;
}

/** The working directory a Codex transcript names in its first line, read once per file. Nothing else in the file is read. */
const codexCwds = new Map<string, string>();
async function codexCwd(path: string): Promise<string> {
  const known = codexCwds.get(path);
  if (known !== undefined) return known;
  let cwd = "";
  const handle = await open(path, "r").catch(() => null);
  if (handle) {
    try {
      const buffer = Buffer.alloc(HEAD_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
      const head = buffer.toString("utf8", 0, bytesRead);
      const first = head.indexOf("\n");
      const match = /"cwd":("(?:[^"\\]|\\.)*")/.exec(first < 0 ? head : head.slice(0, first));
      if (match) cwd = JSON.parse(match[1]!) as string;
    } catch {
      // an unreadable or cut-off first line leaves the file outside every project
    } finally {
      await handle.close();
    }
  }
  codexCwds.set(path, cwd);
  return cwd;
}

async function statAll<Item>(
  paths: string[],
  each: (path: string, size: number, mtimeMs: number) => Promise<Item> | Item,
): Promise<Item[]> {
  const out: Item[] = [];
  for (let at = 0; at < paths.length; at += STAT_BATCH) {
    const batch = await Promise.all(
      paths.slice(at, at + STAT_BATCH).map(async (path) => {
        const info = await stat(path).catch(() => null);
        return info?.isFile() ? each(path, info.size, info.mtimeMs) : null;
      }),
    );
    for (const item of batch) if (item) out.push(item);
  }
  return out;
}

async function walkAll(): Promise<Usage[]> {
  const claudeRoot = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  const codexRoot = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");
  const [claudeFiles, codexFiles] = await Promise.all([listJsonl(claudeRoot), listJsonl(codexRoot)]);
  const totals = new Map<string, Usage>();
  const add = (provider: Provider, key: string, mtimeMs: number, bytes: number) => {
    const day = localDay(mtimeMs);
    const id = `${day}|${provider}|${key}`;
    const row = totals.get(id);
    if (row) row.bytes += bytes;
    else totals.set(id, { day, provider, key, bytes });
  };
  await statAll(claudeFiles, (path, size, mtimeMs) => {
    // projects/<folder>/...: the folder is the first part of the path under the root
    const folder = path.slice(claudeRoot.length + 1).split("/")[0] ?? "";
    add("claude", folder, mtimeMs, size);
  });
  await statAll(codexFiles, async (path, size, mtimeMs) => {
    add("codex", encodeCwd(await codexCwd(path)), mtimeMs, size);
  });
  return [...totals.values()];
}

let cached: { at: number; usage: Usage[] } | null = null;
let walking: Promise<Usage[]> | null = null;

/** Every provider's transcripts as bytes per day and folder. The walk is kept for 30 seconds unless `fresh`. */
export async function walkTranscripts(fresh = false): Promise<Usage[]> {
  if (!fresh && cached && Date.now() - cached.at < WALK_TTL_MS) return cached.usage;
  walking ??= walkAll()
    .then((usage) => {
      cached = { at: Date.now(), usage };
      return usage;
    })
    .finally(() => {
      walking = null;
    });
  return walking;
}
