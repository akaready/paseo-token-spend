import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

interface ProjectRecord {
  projectId: string;
  rootPath: string;
  displayName: string | null;
  customName: string | null;
  projectKey?: string | null;
}
interface WorkspaceRecord {
  workspaceId: string;
  projectId: string;
  cwd: string;
  mainRepoRoot: string | null;
  displayName: string | null;
  title: string | null;
  branch: string | null;
  archivedAt: string | null;
}

export interface Owner {
  projectId: string | null;
  workspaceId: string | null;
}

export interface Attribution {
  projectName(projectId: string | null): string;
  /** The same on every host for the same project: its repo's remote, else its folder's name. Project ids differ per host. */
  projectKey(projectId: string | null): string;
  workspace(workspaceId: string): { name: string; branch: string | null; archived: boolean };
  /** The project and workspace a working directory belongs to: the longest workspace or project path it sits in. */
  ownerOf(cwd: string): Owner;
}

const OUTSIDE = "Outside Paseo";
const TTL_MS = 10_000;

async function readList<Item>(file: string): Promise<Item[]> {
  try {
    const parsed = JSON.parse(await readFile(join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "projects", file), "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as Item[]) : [];
  } catch {
    return [];
  }
}

let cached: { at: number; value: Attribution } | null = null;

/**
 * Where each working directory's spend goes. Paseo's projects and workspaces (archived ones too) are read from its own
 * files; a directory belongs to the longest path it is inside, a workspace's directory before a project's root.
 */
export async function readAttribution(): Promise<Attribution> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const [projects, workspaces] = await Promise.all([readList<ProjectRecord>("projects.json"), readList<WorkspaceRecord>("workspaces.json")]);
  const names = new Map(projects.map((project) => [project.projectId, project.customName || project.displayName || "Untitled"]));
  // A workspace whose project Paseo no longer has joins the project that owns its repo, or stands as one named for its repo.
  const keys = new Map(projects.map((project) => [project.projectId, project.projectKey?.startsWith("remote:") ? project.projectKey : `dir:${basename(project.rootPath) || project.displayName || "untitled"}`]));
  const byRoot = new Map(projects.map((project) => [project.rootPath, project.projectId]));
  const projectOf = (workspace: WorkspaceRecord): string => {
    if (names.has(workspace.projectId)) return workspace.projectId;
    const home = workspace.mainRepoRoot ? byRoot.get(workspace.mainRepoRoot) : undefined;
    if (home) return home;
    const folder = basename(workspace.mainRepoRoot || workspace.cwd) || "Untitled";
    names.set(workspace.projectId, folder);
    keys.set(workspace.projectId, `dir:${folder}`);
    return workspace.projectId;
  };
  const byWorkspace = new Map(workspaces.map((workspace) => [workspace.workspaceId, workspace]));

  const candidates: { path: string; owner: Owner; rank: number }[] = [];
  for (const workspace of workspaces) {
    // A live workspace wins a tie with an archived one over the same directory.
    candidates.push({ path: workspace.cwd, owner: { projectId: projectOf(workspace), workspaceId: workspace.workspaceId }, rank: workspace.archivedAt ? 1 : 0 });
    if (workspace.mainRepoRoot) candidates.push({ path: workspace.mainRepoRoot, owner: { projectId: projectOf(workspace), workspaceId: null }, rank: 3 });
  }
  for (const project of projects) candidates.push({ path: project.rootPath, owner: { projectId: project.projectId, workspaceId: null }, rank: 2 });
  candidates.sort((a, b) => b.path.length - a.path.length || a.rank - b.rank);

  const memo = new Map<string, Owner>();
  const value: Attribution = {
    projectName: (projectId) => (projectId ? (names.get(projectId) ?? "Untitled") : OUTSIDE),
    projectKey: (projectId) => (projectId ? (keys.get(projectId) ?? projectId) : ""),
    workspace(workspaceId) {
      const workspace = byWorkspace.get(workspaceId);
      return {
        name: workspace?.displayName || workspace?.title || workspace?.branch || "Workspace",
        branch: workspace?.branch ?? null,
        archived: Boolean(workspace?.archivedAt),
      };
    },
    ownerOf(cwd) {
      let owner = memo.get(cwd);
      if (!owner) {
        const hit = cwd ? candidates.find((candidate) => cwd === candidate.path || cwd.startsWith(candidate.path.endsWith("/") ? candidate.path : `${candidate.path}/`)) : undefined;
        owner = hit?.owner ?? { projectId: null, workspaceId: null };
        memo.set(cwd, owner);
      }
      return owner;
    },
  };
  cached = { at: Date.now(), value };
  return value;
}
