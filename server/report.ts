import { PROVIDERS, PROVIDER_NAMES, type Period, type Provider, type SpendSettings, spendReport } from "../shared/spend";
import type { z } from "zod";
import { readAttribution, type Attribution } from "./attribution";
import { capacity, loadQuota, measuredIn, planLabel, refreshQuota } from "./quota";
import { dollars, loadRates } from "./rates";
import { eachBucket, localDay, scanIfStale, scanStatus } from "./scan";

export type Report = z.output<typeof spendReport.output>;
type Input = z.output<typeof spendReport.input>;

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

interface Amount {
  /** Usage priced at API rates. */
  weighted: Record<Provider, number>;
  tokens: Record<Provider, number>;
}
const zero = (): Amount => ({ weighted: { claude: 0, codex: 0 }, tokens: { claude: 0, codex: 0 } });
const sum = (amount: Amount, provider: Provider, weighted: number, tokens: number) => {
  amount.weighted[provider] += weighted;
  amount.tokens[provider] += tokens;
};

/** Usage per day, provider and working directory, priced once for every period a report looks at. */
interface Row {
  day: string;
  provider: Provider;
  cwd: string;
  weighted: number;
  tokens: number;
}

function collectRows(): Row[] {
  const rows = new Map<string, Row>();
  for (const bucket of eachBucket()) {
    const id = `${bucket.day}|${bucket.provider}|${bucket.cwd}`;
    const row = rows.get(id) ?? { day: bucket.day, provider: bucket.provider, cwd: bucket.cwd, weighted: 0, tokens: 0 };
    rows.set(id, row);
    row.weighted += dollars(bucket.provider, bucket.model, bucket.tokens);
    row.tokens += bucket.tokens.reduce((total, count) => total + count, 0);
  }
  return [...rows.values()];
}

interface Group extends Amount {
  projectId: string | null;
  workspaceId: string | null;
}

const dayCount = (range: Range) => {
  const at = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))).getTime();
  return Math.round((at(range.to) - at(range.from)) / DAY_MS) + 1;
};

function planName(provider: Provider, price: number): string {
  const label = planLabel(provider);
  if (provider === "claude" && label) return `Claude ${label}`;
  const tier = provider === "claude" ? (price >= 100 ? "Max" : price >= 20 ? "Pro" : "") : price >= 100 ? "Pro" : price >= 20 ? "Plus" : "";
  return tier ? `${PROVIDER_NAMES[provider]} ${tier}` : PROVIDER_NAMES[provider];
}

/** One period: its usage per project and workspace, and what each provider's usage is worth in dollars of its plan. */
function allocate(rows: readonly Row[], range: Range, prices: Record<Provider, number>, attribution: Attribution) {
  const totals = zero();
  const projects = new Map<string, Group & { workspaces: Map<string, Group> }>();
  for (const row of rows) {
    if (row.day < range.from || row.day > range.to || prices[row.provider] <= 0) continue;
    const owner = attribution.ownerOf(row.cwd);
    sum(totals, row.provider, row.weighted, row.tokens);
    const projectKey = owner.projectId ?? "";
    const project = projects.get(projectKey) ?? { ...zero(), ...owner, workspaceId: null, workspaces: new Map() };
    projects.set(projectKey, project);
    sum(project, row.provider, row.weighted, row.tokens);
    const workspaceKey = owner.workspaceId ?? "";
    const workspace = project.workspaces.get(workspaceKey) ?? { ...zero(), ...owner };
    project.workspaces.set(workspaceKey, workspace);
    sum(workspace, row.provider, row.weighted, row.tokens);
  }

  const days = dayCount(range);
  const plans = PROVIDERS.filter((provider) => prices[provider] > 0).map((provider) => {
    const planUsd = prices[provider] * range.planFactor;
    const overall = capacity(provider);
    const inside = measuredIn(provider, range.from, range.to);
    const weekly = inside.weekly ?? overall.weekly;
    return {
      provider,
      planUsd,
      capacity: weekly === null ? null : (weekly * days) / 7,
      measured: weekly !== null && inside.measured,
      lowConfidence: weekly !== null && inside.weekly === null && overall.lowConfidence,
    };
  });
  /** Dollars of the plans that some weighted usage accounts for. */
  const usd = (amount: Amount, only?: Provider) =>
    plans.reduce((total, plan) => {
      if (only && plan.provider !== only) return total;
      const weighted = amount.weighted[plan.provider];
      if (plan.capacity) return total + (weighted / plan.capacity) * plan.planUsd;
      return total + (totals.weighted[plan.provider] > 0 ? (weighted / totals.weighted[plan.provider]) * plan.planUsd : 0);
    }, 0);
  const usedUsd = usd(totals);
  const planUsd = plans.reduce((total, plan) => total + plan.planUsd, 0);
  return { totals, projects: [...projects.values()], plans, usd, usedUsd, planUsd };
}

const tokensOf = (amount: Amount, only?: Provider) => PROVIDERS.reduce((total, provider) => total + (!only || only === provider ? amount.tokens[provider] : 0), 0);

export async function buildReport(input: Input, settings: SpendSettings): Promise<Report> {
  scanIfStale(input.refresh);
  void refreshQuota(input.refresh);
  const [attribution] = await Promise.all([readAttribution(), loadRates(), loadQuota()]);
  const rows = collectRows();
  const prices: Record<Provider, number> = {
    claude: input.provider === "codex" ? 0 : settings.plans.claude,
    codex: input.provider === "claude" ? 0 : settings.plans.codex,
  };
  const range = periodRange(input.period, input.offset, settings.cycleDay);
  const now = allocate(rows, range, prices, attribution);
  const measuredAll = (plans: typeof now.plans) => plans.length > 0 && plans.every((plan) => plan.measured);

  const projects = now.projects
    .map((project) => {
      const usd = now.usd(project);
      return {
        projectId: project.projectId,
        name: attribution.projectName(project.projectId),
        tokens: tokensOf(project),
        usd,
        share: now.planUsd > 0 ? usd / now.planUsd : 0,
        shareOfUsed: now.usedUsd > 0 ? usd / now.usedUsd : 0,
        byProvider: PROVIDERS.filter((provider) => project.tokens[provider] > 0).map((provider) => ({ provider, tokens: project.tokens[provider], usd: now.usd(project, provider) })),
        workspaces: [...project.workspaces.values()]
          .map((workspace) => {
            const wsUsd = now.usd(workspace);
            const info = workspace.workspaceId ? attribution.workspace(workspace.workspaceId) : { name: "Other", branch: null, archived: false };
            return {
              workspaceId: workspace.workspaceId,
              ...info,
              tokens: tokensOf(workspace),
              usd: wsUsd,
              share: now.planUsd > 0 ? wsUsd / now.planUsd : 0,
              shareOfUsed: now.usedUsd > 0 ? wsUsd / now.usedUsd : 0,
            };
          })
          .sort((a, b) => b.usd - a.usd || b.tokens - a.tokens),
      };
    })
    .sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);

  const count = input.period === "month" ? 6 : 8;
  const history = Array.from({ length: count }, (_, at) => {
    const offset = at - count + 1;
    const past = periodRange(input.period, offset, settings.cycleDay);
    const slice = offset === 0 ? now : allocate(rows, past, prices, attribution);
    const ranked = slice.projects
      .map((project) => ({ projectId: project.projectId, name: attribution.projectName(project.projectId), usd: slice.usd(project) }))
      .sort((a, b) => b.usd - a.usd);
    const top = ranked.slice(0, 3);
    return {
      label: past.short,
      offset,
      usedUsd: slice.usedUsd,
      planUsd: slice.planUsd,
      measured: measuredAll(slice.plans),
      top,
      otherUsd: Math.max(0, slice.usedUsd - top.reduce((total, row) => total + row.usd, 0)),
    };
  });

  return {
    label: range.label,
    from: range.from,
    to: range.to,
    measured: measuredAll(now.plans),
    scan: scanStatus(),
    providers: now.plans.map((plan) => {
      const used = now.usd(now.totals, plan.provider);
      const calibrated = plan.capacity !== null;
      return {
        provider: plan.provider,
        plan: planName(plan.provider, prices[plan.provider]),
        tokens: now.totals.tokens[plan.provider],
        weightedUsd: now.totals.weighted[plan.provider],
        usedUsd: used,
        planUsd: plan.planUsd,
        unspentUsd: calibrated || used === 0 ? Math.max(0, plan.planUsd - used) : 0,
        usedPct: plan.planUsd > 0 ? (used / plan.planUsd) * 100 : 0,
        calibrated,
        measured: plan.measured,
        lowConfidence: plan.lowConfidence,
      };
    }),
    projects,
    history,
  };
}
