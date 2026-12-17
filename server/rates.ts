import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider } from "../shared/spend";

/** Tokens of one kind of use: fresh input, cache read, cache write (5 minute), cache write (1 hour), output. */
export type Tokens = [fresh: number, cacheRead: number, cacheWrite5m: number, cacheWrite1h: number, output: number];

interface Rate {
  input: number;
  output: number;
  read: number;
  write: number;
  writeLong: number;
}

interface FileRate {
  inputPerToken: number;
  outputPerToken: number;
  cacheReadPerToken: number | null;
  cacheWritePerToken: number | null;
  cacheWriteLongTtlPerToken: number | null;
}

const MTOK = 1e-6;
const rate = (input: number, output: number): Rate => ({ input: input * MTOK, output: output * MTOK, read: input * 0.1 * MTOK, write: input * 1.25 * MTOK, writeLong: input * 2 * MTOK });

/** Used when a model is in no rates file, by family. The provider's median rate stands in for an unknown model. */
const FAMILIES: { match: RegExp; rate: Rate }[] = [
  { match: /fable/, rate: rate(10, 50) },
  { match: /opus/, rate: rate(5, 25) },
  { match: /sonnet/, rate: rate(3, 15) },
  { match: /haiku/, rate: rate(1, 5) },
  { match: /codex|gpt/, rate: rate(1.25, 10) },
];
const MEDIAN: Record<Provider, Rate> = { claude: rate(3, 15), codex: rate(1.25, 10) };

/** A model name without its date, context suffix or hosting prefix, so "claude-opus-5-5-20260101[1m]" finds "claude-opus-5-5". */
function normalize(model: string): string {
  return model
    .toLowerCase()
    .replace(/\[.*\]$/, "")
    .replace(/^.*\//, "")
    .replace(/^(global|us|eu|apac)\./, "")
    .replace(/^anthropic\./, "")
    .replace(/[-@]\d{8}$/, "")
    .replace(/-v\d+:\d+$/, "");
}

let table: { at: number; mtimeMs: number; exact: Map<string, Rate>; loose: Map<string, Rate> } | null = null;

async function loadTable() {
  if (table && Date.now() - table.at < 60_000) return table;
  const file = join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "usage-limits", "model-rates.json");
  const mtimeMs = (await stat(file).catch(() => null))?.mtimeMs ?? 0;
  if (table && table.mtimeMs === mtimeMs) {
    table.at = Date.now();
    return table;
  }
  const exact = new Map<string, Rate>();
  const loose = new Map<string, Rate>();
  try {
    const rates = (JSON.parse(await readFile(file, "utf8")) as { rates?: Record<string, FileRate> }).rates ?? {};
    const keys = Object.keys(rates).sort((a, b) => Number(a.includes("/") || a.includes(".")) - Number(b.includes("/") || b.includes(".")));
    for (const key of keys) {
      const entry = rates[key]!;
      if (!(entry.inputPerToken > 0)) continue;
      const input = entry.inputPerToken;
      const value: Rate = {
        input,
        output: entry.outputPerToken,
        read: entry.cacheReadPerToken ?? input * 0.1,
        write: entry.cacheWritePerToken ?? input * 1.25,
        writeLong: entry.cacheWriteLongTtlPerToken ?? input * 2,
      };
      exact.set(key, value);
      // bare names come first, so a hosted copy of a model never replaces the plain entry
      const name = normalize(key);
      if (!loose.has(name)) loose.set(name, value);
    }
  } catch {
    // no rates file: the built-in families price everything
  }
  table = { at: Date.now(), mtimeMs, exact, loose };
  return table;
}

const resolved = new Map<string, Rate>();

/** Loads the rates file; call before `dollars`. */
export async function loadRates(): Promise<void> {
  const before = table;
  await loadTable();
  if (table !== before) resolved.clear();
}

function rateOf(provider: Provider, model: string): Rate {
  const id = `${provider}|${model}`;
  let found = resolved.get(id);
  if (!found) {
    const name = normalize(model);
    const trimmed = name.replace(/-\d+$/, "");
    found =
      table?.exact.get(model) ??
      table?.loose.get(name) ??
      (trimmed !== name ? table?.loose.get(trimmed) : undefined) ??
      FAMILIES.find((family) => family.match.test(name))?.rate ??
      MEDIAN[provider];
    resolved.set(id, found);
  }
  return found;
}

/** What these tokens would cost at API rates, in dollars. */
export function dollars(provider: Provider, model: string, tokens: Tokens): number {
  const r = rateOf(provider, model);
  return tokens[0] * r.input + tokens[1] * r.read + tokens[2] * r.write + tokens[3] * r.writeLong + tokens[4] * r.output;
}
