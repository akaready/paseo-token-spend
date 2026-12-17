import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** The screen that shows the spend. */
export const SCREEN_ID = "spend";

export const PROVIDERS = ["claude", "codex"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_NAMES: Record<Provider, string> = { claude: "Claude", codex: "Codex" };

export const PERIODS = ["week", "month"] as const;
export type Period = (typeof PERIODS)[number];

export const spendSettings = defineSettings({
  id: "preferences",
  scope: "host",
  version: 1,
  schema: z.object({
    /** What each provider's plan costs a month, in dollars. 0 leaves the provider out. */
    plans: z.object({ claude: z.number().min(0).default(200), codex: z.number().min(0).default(100) }).default({ claude: 200, codex: 100 }),
    /** The day a month starts on, so a month matches the invoice. */
    cycleDay: z.number().int().min(1).max(28).default(1),
  }),
});
export type SpendSettings = z.output<typeof spendSettings.schema>;

const providerShare = z.object({ provider: z.enum(PROVIDERS), tokens: z.number(), usd: z.number() });

export const spendReport = defineRpc({
  name: "spend.report",
  input: z.object({
    period: z.enum(PERIODS),
    /** 0 is the current period, -1 the one before. */
    offset: z.number().int().max(0),
    provider: z.enum(["all", ...PROVIDERS]),
    /** Starts a rescan of the transcripts now rather than when the last one is 30 seconds old. */
    refresh: z.boolean().optional(),
  }),
  output: z.object({
    label: z.string(),
    /** The first and last day of the period, as YYYY-MM-DD. */
    from: z.string(),
    to: z.string(),
    /** False when any dollars shown are estimated from the recent quota rather than measured in the period. */
    measured: z.boolean(),
    scan: z.object({ scanning: z.boolean(), filesDone: z.number(), filesTotal: z.number(), lastScanAt: z.number() }),
    providers: z.array(
      z.object({
        provider: z.enum(PROVIDERS),
        plan: z.string(),
        /** Every token the period's usage processed: fresh input, cache reads and writes, and output. */
        tokens: z.number(),
        /** The usage priced at API rates. */
        weightedUsd: z.number(),
        /** The dollars of the plan the usage accounts for. Not capped: over the plan it shows the truth. */
        usedUsd: z.number(),
        /** The plan's price for this period. */
        planUsd: z.number(),
        /** What is left of the plan; 0 when the quota is not calibrated and the plan is only split by share. */
        unspentUsd: z.number(),
        /** Used over plan, as a percent. */
        usedPct: z.number(),
        /** Whether a live or stored quota reading turned usage into plan dollars. */
        calibrated: z.boolean(),
        /** Whether a quota reading was taken inside this period. */
        measured: z.boolean(),
        lowConfidence: z.boolean(),
      }),
    ),
    projects: z.array(
      z.object({
        projectId: z.string().nullable(),
        name: z.string(),
        tokens: z.number(),
        /** Dollars of the plans this project used. */
        usd: z.number(),
        /** Its share of the plans' price, so the shares of all projects and the unspent remainder add up to 1. */
        share: z.number(),
        /** Its share of what was used. */
        shareOfUsed: z.number(),
        byProvider: z.array(providerShare),
        workspaces: z.array(
          z.object({
            workspaceId: z.string().nullable(),
            name: z.string(),
            branch: z.string().nullable(),
            archived: z.boolean(),
            tokens: z.number(),
            usd: z.number(),
            share: z.number(),
            shareOfUsed: z.number(),
          }),
        ),
      }),
    ),
    history: z.array(
      z.object({
        label: z.string(),
        offset: z.number(),
        usedUsd: z.number(),
        planUsd: z.number(),
        measured: z.boolean(),
        top: z.array(z.object({ projectId: z.string().nullable(), name: z.string(), usd: z.number() })),
        otherUsd: z.number(),
      }),
    ),
  }),
});

/** Each project's own icon, as Paseo shows it in its sidebar (a data URI), by project id; a project with none is absent. */
export const spendIcons = defineRpc({
  name: "spend.icons",
  input: z.object({}),
  output: z.object({ icons: z.record(z.string(), z.string()) }),
});
