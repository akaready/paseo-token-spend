import { PROVIDERS, PROVIDER_NAMES, type Period, type Provider, type SpendSettings, spendReport } from "../shared/spend";
import type { z } from "zod";
import { readAttribution, type Attribution } from "./attribution";
import { localDay, walkTranscripts, type Usage } from "./walk";

export type Report = z.output<typeof spendReport.output>;
type Input = z.output<typeof spendReport.input>;

/** A transcript's bytes per token. Only a guess: lines of JSON carry far more than their tokens. One figure per provider. */
const BYTES_PER_TOKEN: Record<Provider, number> = { claude: 4, codex: 4 };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;

interface Range {
  label: string;
  short: string;
  from: string;
  to: string;
  /** How much of a plan's monthly price the period carries: 1 for a month, 7 / days in the month for a week. */
  planFactor: number;
}

const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** The period `offset` periods back from the one that holds `now`. A month starts on `cycleDay`; a week on Monday. */
export function periodRange(period: Period, offset: number, cycleDay: number, now = new Date()): Range {
  const thisYear = now.getFullYear();
  if (period === "week") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const mid = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 3);
    const part = (date: Date) => `${MONTHS[date.getMonth()]} ${date.getDate()}`;
    const year = end.getFullYear() === thisYear ? "" : `, ${end.getFullYear()}`;
    return {
      label: start.getMonth() === end.getMonth() ? `${part(start)} – ${end.getDate()}${year}` : `${part(start)} – ${part(end)}${year}`,
      short: part(start),
      from: localDay(start.getTime()),
      to: localDay(end.getTime()),
      planFactor: 7 / daysIn(mid.getFullYear(), mid.getMonth()),
    };
  }
  const monthIndex = now.getFullYear() * 12 + now.getMonth() - (now.getDate() < cycleDay ? 1 : 0) + offset;
  const start = new Date(Math.floor(monthIndex / 12), monthIndex % 12, cycleDay);
  const next = new Date(start.getFullYear(), start.getMonth() + 1, cycleDay);
  const end = new Date(next.getFullYear(), next.getMonth(), next.getDate() - 1);
  const year = end.getFullYear() === thisYear ? "" : `, ${end.getFullYear()}`;
  return {
    label:
      cycleDay === 1
        ? `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}`
        : `${MONTHS[start.getMonth()]} ${start.getDate()} – ${MONTHS[end.getMonth()]} ${end.getDate()}${year}`,
    short: cycleDay === 1 ? MONTHS[start.getMonth()]! : `${MONTHS[start.getMonth()]} ${start.getDate()}`,
    from: localDay(start.getTime()),
    to: localDay(end.getTime()),
    planFactor: 1,
  };
}

type Bytes = Record<Provider, number>;
const zero = (): Bytes => ({ claude: 0, codex: 0 });

interface Group {
  projectId: string | null;
  workspaceId: string | null;
  bytes: Bytes;
}

/** A period's bytes per project and workspace, and what each is worth in dollars of the plans in `prices`. */
function allocate(usage: readonly Usage[], range: Range, prices: Record<Provider, number>, attribution: Attribution) {
  const totals = zero();
  const projects = new Map<string, Group & { workspaces: Map<string, Group> }>();
  for (const row of usage) {
    if (row.day < range.from || row.day > range.to || prices[row.provider] <= 0) continue;
    const owner = attribution.ownerOf(row.key);
    totals[row.provider] += row.bytes;
    const projectKey = owner.projectId ?? "";
    const project = projects.get(projectKey) ?? { ...owner, workspaceId: null, bytes: zero(), workspaces: new Map() };
    projects.set(projectKey, project);
    project.bytes[row.provider] += row.bytes;
    const workspaceKey = owner.workspaceId ?? "";
    const workspace = project.workspaces.get(workspaceKey) ?? { ...owner, bytes: zero() };
    project.workspaces.set(workspaceKey, workspace);
    workspace.bytes[row.provider] += row.bytes;
  }
  const usd = (bytes: Bytes) =>
    PROVIDERS.reduce((sum, provider) => sum + (totals[provider] > 0 ? (bytes[provider] / totals[provider]) * prices[provider] * range.planFactor : 0), 0);
  return { totals, projects: [...projects.values()], usd };
}

const tokensOf = (bytes: Bytes) => PROVIDERS.reduce((sum, provider) => sum + bytes[provider] / BYTES_PER_TOKEN[provider], 0);
const bytesOf = (bytes: Bytes) => bytes.claude + bytes.codex;

function planName(provider: Provider, price: number): string {
  const tier = provider === "claude" ? (price >= 100 ? "Max" : price >= 20 ? "Pro" : "") : price >= 100 ? "Pro" : price >= 20 ? "Plus" : "";
  return tier ? `${PROVIDER_NAMES[provider]} ${tier}` : PROVIDER_NAMES[provider];
}

export async function buildReport(input: Input, settings: SpendSettings): Promise<Report> {
  const [usage, attribution] = await Promise.all([walkTranscripts(input.refresh), readAttribution()]);
  const prices: Record<Provider, number> = {
    claude: input.provider === "codex" ? 0 : settings.plans.claude,
    codex: input.provider === "claude" ? 0 : settings.plans.codex,
  };
  const range = periodRange(input.period, input.offset, settings.cycleDay);
  const now = allocate(usage, range, prices, attribution);
  const totalUsd = now.usd(now.totals);

  const projects = now.projects
    .map((project) => {
      const usd = now.usd(project.bytes);
      return {
        projectId: project.projectId,
        name: attribution.projectName(project.projectId),
        bytes: bytesOf(project.bytes),
        tokens: tokensOf(project.bytes),
        share: totalUsd > 0 ? usd / totalUsd : 0,
        usd,
        byProvider: PROVIDERS.filter((provider) => project.bytes[provider] > 0).map((provider) => {
          const only = { ...zero(), [provider]: project.bytes[provider] };
          return { provider, bytes: only[provider], tokens: tokensOf(only), usd: now.usd(only) };
        }),
        workspaces: [...project.workspaces.values()]
          .map((workspace) => {
            const wsUsd = now.usd(workspace.bytes);
            const info = workspace.workspaceId ? attribution.workspace(workspace.workspaceId) : { name: "Other", branch: null, archived: false };
            return {
              workspaceId: workspace.workspaceId,
              ...info,
              bytes: bytesOf(workspace.bytes),
              tokens: tokensOf(workspace.bytes),
              share: totalUsd > 0 ? wsUsd / totalUsd : 0,
              usd: wsUsd,
            };
          })
          .sort((a, b) => b.usd - a.usd || b.bytes - a.bytes),
      };
    })
    .sort((a, b) => b.usd - a.usd || b.bytes - a.bytes);

  const count = input.period === "month" ? 6 : 8;
  const history = Array.from({ length: count }, (_, at) => {
    const offset = at - count + 1;
    const past = periodRange(input.period, offset, settings.cycleDay);
    const slice = allocate(usage, past, prices, attribution);
    const rows = slice.projects
      .map((project) => ({ projectId: project.projectId, name: attribution.projectName(project.projectId), usd: slice.usd(project.bytes) }))
      .sort((a, b) => b.usd - a.usd);
    const usd = slice.usd(slice.totals);
    const top = rows.slice(0, 3);
    return { label: past.short, offset, usd, top, otherUsd: Math.max(0, usd - top.reduce((sum, row) => sum + row.usd, 0)) };
  });

  return {
    label: range.label,
    from: range.from,
    to: range.to,
    providers: PROVIDERS.filter((provider) => prices[provider] > 0).map((provider) => ({
      provider,
      plan: planName(provider, prices[provider]),
      bytes: now.totals[provider],
      tokens: now.totals[provider] / BYTES_PER_TOKEN[provider],
      usd: now.totals[provider] > 0 ? prices[provider] * range.planFactor : 0,
      planUsd: prices[provider] * range.planFactor,
    })),
    projects,
    history,
  };
}
