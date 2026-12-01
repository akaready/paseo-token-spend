import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** An image's data URI from its first bytes, or null for a type the screen cannot draw (SVG and ICO use the fallback). */
function dataUri(bytes: Buffer): string | null {
  const type = bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    ? "image/png"
    : bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      ? "image/jpeg"
      : bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP"
        ? "image/webp"
        : bytes.subarray(0, 3).toString("latin1") === "GIF"
          ? "image/gif"
          : null;
  return type ? `data:${type};base64,${bytes.toString("base64")}` : null;
}

/**
 * Each project's icon, as Paseo shows it in its sidebar, by project id. Paseo keeps them as
 * ~/.paseo/projects/icons/<sha256 of the project id>.bin, with the projects in ~/.paseo/projects/projects.json; neither the
 * plugin SDK nor the daemon API hands them to a plugin, so they are read from there. A project with none is absent.
 */
export function readProjectIcons(): { icons: Record<string, string> } {
  const out: Record<string, string> = {};
  try {
    const home = join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "projects");
    const projects = JSON.parse(readFileSync(join(home, "projects.json"), "utf8")) as { projectId: string }[];
    for (const { projectId } of projects) {
      const file = join(home, "icons", `${createHash("sha256").update(projectId).digest("hex")}.bin`);
      if (!existsSync(file)) continue;
      const uri = dataUri(readFileSync(file));
      if (uri) out[projectId] = uri;
    }
  } catch {
    // no icons: the pickers use a neutral one
  }
  return { icons: out };
}
