import { PROVIDERS, type Provider, type Raw, type SpendSettings } from "../shared/spend";
import { hostId } from "./host-id";
import { readAttribution } from "./attribution";
import { liveReadings, loadQuota, planLabels, refreshQuota, storedReadings } from "./quota";
import { dollars, loadRates } from "./rates";
import { eachBucket, eachHour, scanIfStale, scanStatus } from "./scan";

const HOUR_MS = 3_600_000;

/** This host's usage and quota as mergeable numbers: no plan prices, no dollars of a plan. */
export async function buildRaw(settings: SpendSettings, refresh?: boolean): Promise<Raw> {
  scanIfStale(refresh);
  void refreshQuota(refresh);
  const [attribution] = await Promise.all([readAttribution(), loadRates(), loadQuota()]);

  const hours: Record<Provider, Map<number, number>> = { claude: new Map(), codex: new Map() };
  for (const row of eachHour()) {
    const hour = Math.round(row.startMs / HOUR_MS);
    hours[row.provider].set(hour, (hours[row.provider].get(hour) ?? 0) + dollars(row.provider, row.model, row.tokens));
  }

  // Usage per day, provider and working directory, then per project and workspace.
  const days = new Map<string, { day: string; provider: Provider; cwd: string; weighted: number; tokens: number }>();
  for (const bucket of eachBucket()) {
    const id = `${bucket.day}|${bucket.provider}|${bucket.cwd}`;
    const row = days.get(id) ?? { day: bucket.day, provider: bucket.provider, cwd: bucket.cwd, weighted: 0, tokens: 0 };
    days.set(id, row);
    row.weighted += dollars(bucket.provider, bucket.model, bucket.tokens);
    row.tokens += bucket.tokens.reduce((total, count) => total + count, 0);
  }
  const projects = new Map<string, Raw["projects"][number]>();
  const rows = new Map<string, Raw["projects"][number]["workspaces"][number]>();
  for (const row of days.values()) {
    const owner = attribution.ownerOf(row.cwd);
    const key = attribution.projectKey(owner.projectId);
    let project = projects.get(key);
    if (!project) {
      project = { key, projectId: owner.projectId, name: attribution.projectName(owner.projectId), workspaces: [] };
      projects.set(key, project);
    }
    const id = `${key}|${owner.workspaceId ?? ""}`;
    let workspace = rows.get(id);
    if (!workspace) {
      const info = owner.workspaceId ? attribution.workspace(owner.workspaceId) : { name: "Other", branch: null, archived: false };
      workspace = { workspaceId: owner.workspaceId, ...info, rows: [] };
      rows.set(id, workspace);
      project.workspaces.push(workspace);
    }
    workspace.rows.push([row.day, row.provider, row.weighted, row.tokens]);
  }

  const labels = planLabels();
  return {
    version: 1,
    hostId: await hostId(),
    settings: { plans: settings.plans, cycleDay: settings.cycleDay },
    scan: scanStatus(),
    hours: { claude: [...hours.claude], codex: [...hours.codex] },
    hoursFrom: 0,
    labels,
    live: PROVIDERS.flatMap((provider) => {
      const reading = liveReadings()[provider];
      return reading ? [{ provider, usedPct: reading.usedPct, windowStart: reading.windowStart, fetchedAt: reading.fetchedAt }] : [];
    }),
    readings: storedReadings().map(({ at, provider, windowStart, usedPct, weighted }) => ({ at, provider, windowStart, usedPct, weighted })),
    projects: [...projects.values()],
  };
}
