import type { z } from "zod";
import { PROVIDERS, PROVIDER_NAMES, type Period, type Provider, type Raw, reportSchema } from "./spend";

export type Report = z.output<typeof reportSchema>;
export interface ReportInput {
  period: Period;
  /** 0 is the current period, -1 the one before. */
  offset: number;
  provider: "all" | Provider;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_PCT = 10;
const HALF_LIFE_DAYS = 14;

/** The local calendar day of a time, as YYYY-MM-DD. */
export function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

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

interface Reading {
  at: number;
  provider: Provider;
  windowStart: number;
  usedPct: number;
  /** What every host's usage in the window was worth when the reading was taken. */
  weighted: number;
}

/** Every host's raw data as one account: usage summed, one set of quota readings, the first host's settings. */
interface Account {
  hosts: readonly Raw[];
  readings: Reading[];
  live: Partial<Record<Provider, { windowStart: number }>>;
}

const dailyTotals = new WeakMap<Raw, Record<Provider, Map<string, number>>>();

/**
 * What a host's usage of a provider between two times was worth at API rates, in dollars. Before the hours a host
 * carries begin, it is the host's daily totals for the days the span touches.
 */
function weightedBetween(raw: Raw, provider: Provider, startMs: number, endMs = Infinity): number {
  let total = 0;
  if (startMs >= raw.hoursFrom) {
    for (const [hour, weighted] of raw.hours[provider]) {
      const at = hour * HOUR_MS;
      if (at >= startMs && at < endMs) total += weighted;
    }
    return total;
  }
  let days = dailyTotals.get(raw);
  if (!days) {
    days = { claude: new Map(), codex: new Map() };
    for (const project of raw.projects) for (const workspace of project.workspaces) for (const [day, kind, weighted] of workspace.rows) days[kind].set(day, (days[kind].get(day) ?? 0) + weighted);
    dailyTotals.set(raw, days);
  }
  const from = localDay(startMs);
  const to = localDay(endMs);
  for (const [day, weighted] of days[provider]) if (day >= from && day <= to) total += weighted;
  return total;
}

/**
 * Merges the hosts that share an account. A host's own reading already carries its own usage; the other hosts' usage in
 * the same window is added from their hours. The same look at the quota seen by two hosts counts once.
 */
function combine(hosts: readonly Raw[]): Account {
  const found = new Map<string, Reading>();
  hosts.forEach((host, at) => {
    for (const reading of host.readings) {
      const others = hosts.reduce((total, other, index) => (index === at ? total : total + weightedBetween(other, reading.provider, reading.windowStart, reading.at)), 0);
      const merged = { ...reading, weighted: reading.weighted + others };
      const key = `${reading.provider}|${reading.windowStart}|${reading.usedPct}`;
      const before = found.get(key);
      if (!before || merged.at > before.at) found.set(key, merged);
    }
  });
  const live: Account["live"] = {};
  for (const provider of PROVIDERS) {
    const latest = hosts.flatMap((host) => host.live.filter((item) => item.provider === provider)).sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
    if (latest) live[provider] = { windowStart: latest.windowStart };
  }
  return { hosts, readings: [...found.values()].sort((a, b) => a.at - b.at), live };
}

const median = (values: { value: number; weight: number }[]) => {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((total, item) => total + item.weight, 0);
  let run = 0;
  for (const item of sorted) {
    run += item.weight;
    if (run >= total / 2) return item.value;
  }
  return sorted[sorted.length - 1]!.value;
};

const capacityOf = (reading: { usedPct: number; weighted: number }) => (reading.weighted / reading.usedPct) * 100;

/** The weekly capacity in weighted dollars, from the readings of 10% and up, recent ones counting more. */
function capacity(account: Account, provider: Provider, now: number): { weekly: number | null; lowConfidence: boolean } {
  const mine = account.readings.filter((reading) => reading.provider === provider && reading.weighted > 0);
  const strong = mine.filter((reading) => reading.usedPct >= MIN_PCT);
  if (strong.length > 0) {
    return { weekly: median(strong.map((reading) => ({ value: capacityOf(reading), weight: 0.5 ** ((now - reading.at) / DAY_MS / HALF_LIFE_DAYS) }))), lowConfidence: false };
  }
  const latest = mine[mine.length - 1];
  return latest ? { weekly: capacityOf(latest), lowConfidence: true } : { weekly: null, lowConfidence: false };
}

/** Readings (and the live one) whose quota window began in a period, as capacity in weekly weighted dollars. */
function measuredIn(account: Account, provider: Provider, from: string, to: string): { weekly: number | null; measured: boolean } {
  const inside = (windowStart: number) => localDay(windowStart) >= from && localDay(windowStart) <= to;
  const stored = account.readings.filter((reading) => reading.provider === provider && inside(reading.windowStart));
  const current = account.live[provider];
  const measured = stored.length > 0 || Boolean(current && inside(current.windowStart));
  const strong = stored.filter((reading) => reading.usedPct >= MIN_PCT && reading.weighted > 0);
  return { weekly: strong.length > 0 ? median(strong.map((reading) => ({ value: capacityOf(reading), weight: 1 }))) : null, measured };
}

const dayCount = (range: Range) => {
  const at = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))).getTime();
  return Math.round((at(range.to) - at(range.from)) / DAY_MS) + 1;
};

function planName(provider: Provider, price: number, label: string | null): string {
  if (provider === "claude" && label) return `Claude ${label}`;
  const tier = provider === "claude" ? (price >= 100 ? "Max" : price >= 20 ? "Pro" : "") : price >= 100 ? "Pro" : price >= 20 ? "Plus" : "";
  return tier ? `${PROVIDER_NAMES[provider]} ${tier}` : PROVIDER_NAMES[provider];
}

interface Group extends Amount {
  name: string;
  projectId: string | null;
  workspaceId: string | null;
  branch: string | null;
  archived: boolean;
}

/** One period: its usage per project and workspace, and what each provider's usage is worth in dollars of its plan. */
function allocate(account: Account, range: Range, prices: Record<Provider, number>, now: number) {
  const totals = zero();
  const projects = new Map<string, Group & { workspaces: Map<string, Group> }>();
  for (const host of account.hosts) {
    for (const source of host.projects) {
      for (const workspace of source.workspaces) {
        for (const [day, provider, weighted, tokens] of workspace.rows) {
          if (day < range.from || day > range.to || prices[provider] <= 0) continue;
          sum(totals, provider, weighted, tokens);
          const project = projects.get(source.key) ?? { ...zero(), name: source.name, projectId: source.projectId, workspaceId: null, branch: null, archived: false, workspaces: new Map() };
          projects.set(source.key, project);
          sum(project, provider, weighted, tokens);
          const id = workspace.workspaceId ?? "";
          if (workspace.hidden) continue;
          const group = project.workspaces.get(id) ?? { ...zero(), ...workspace, projectId: source.projectId };
          project.workspaces.set(id, group);
          sum(group, provider, weighted, tokens);
        }
      }
    }
  }

  const days = dayCount(range);
  const plans = PROVIDERS.filter((provider) => prices[provider] > 0).map((provider) => {
    const planUsd = prices[provider] * range.planFactor;
    const overall = capacity(account, provider, now);
    const inside = measuredIn(account, provider, range.from, range.to);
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
  return { totals, projects: [...projects.entries()], plans, usd, usedUsd, planUsd };
}

const tokensOf = (amount: Amount, only?: Provider) => PROVIDERS.reduce((total, provider) => total + (!only || only === provider ? amount.tokens[provider] : 0), 0);

/**
 * The report for one account from the raw data of every host that shares it. With one host it is that host's report.
 * The first host's settings and project names win.
 */
export function buildReport(hosts: readonly Raw[], input: ReportInput, now = Date.now()): Report {
  const first = hosts[0]!;
  const account = combine(hosts);
  const prices: Record<Provider, number> = {
    claude: input.provider === "codex" ? 0 : first.settings.plans.claude,
    codex: input.provider === "claude" ? 0 : first.settings.plans.codex,
  };
  const cycleDay = first.settings.cycleDay;
  const label = (provider: Provider) => hosts.map((host) => host.labels[provider]).find(Boolean) ?? null;
  const range = periodRange(input.period, input.offset, cycleDay, new Date(now));
  const current = allocate(account, range, prices, now);
  const measuredAll = (plans: typeof current.plans) => plans.length > 0 && plans.every((plan) => plan.measured);

  const projects = current.projects
    .map(([, project]) => {
      const usd = current.usd(project);
      return {
        projectId: project.projectId,
        name: project.name,
        tokens: tokensOf(project),
        usd,
        share: current.planUsd > 0 ? usd / current.planUsd : 0,
        shareOfUsed: current.usedUsd > 0 ? usd / current.usedUsd : 0,
        byProvider: PROVIDERS.filter((provider) => project.tokens[provider] > 0).map((provider) => ({ provider, tokens: project.tokens[provider], usd: current.usd(project, provider) })),
        workspaces: [...project.workspaces.values()]
          .map((workspace) => {
            const wsUsd = current.usd(workspace);
            return {
              workspaceId: workspace.workspaceId,
              name: workspace.name,
              branch: workspace.branch,
              archived: workspace.archived,
              tokens: tokensOf(workspace),
              usd: wsUsd,
              share: current.planUsd > 0 ? wsUsd / current.planUsd : 0,
              shareOfUsed: current.usedUsd > 0 ? wsUsd / current.usedUsd : 0,
            };
          })
          .sort((a, b) => b.usd - a.usd || b.tokens - a.tokens),
      };
    })
    .sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);

  const count = input.period === "month" ? 6 : 8;
  const history = Array.from({ length: count }, (_, at) => {
    const offset = at - count + 1;
    const past = periodRange(input.period, offset, cycleDay, new Date(now));
    const slice = offset === 0 ? current : allocate(account, past, prices, now);
    const ranked = slice.projects.map(([, project]) => ({ projectId: project.projectId, name: project.name, usd: slice.usd(project) })).sort((a, b) => b.usd - a.usd);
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
    measured: measuredAll(current.plans),
    scan: {
      scanning: hosts.some((host) => host.scan.scanning),
      filesDone: hosts.reduce((total, host) => total + host.scan.filesDone, 0),
      filesTotal: hosts.reduce((total, host) => total + host.scan.filesTotal, 0),
      lastScanAt: Math.max(...hosts.map((host) => host.scan.lastScanAt)),
    },
    providers: current.plans.map((plan) => {
      const used = current.usd(current.totals, plan.provider);
      const calibrated = plan.capacity !== null;
      return {
        provider: plan.provider,
        plan: planName(plan.provider, prices[plan.provider], label(plan.provider)),
        tokens: current.totals.tokens[plan.provider],
        weightedUsd: current.totals.weighted[plan.provider],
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
