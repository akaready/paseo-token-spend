import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

let cached: string | null = null;

/** A random id for this host, made once and kept in the plugin's data folder. */
export async function hostId(): Promise<string> {
  if (cached) return cached;
  const dir = join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "plugin-data", "token-spend");
  const file = join(dir, "host.json");
  try {
    cached = (JSON.parse(await readFile(file, "utf8")) as { id: string }).id;
  } catch {
    cached = randomUUID();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify({ id: cached }));
  }
  return cached;
}
