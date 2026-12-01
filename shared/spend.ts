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
    plans: z.object({ claude: z.number().min(0).default(200), codex: z.number().min(0).default(20) }).default({ claude: 200, codex: 20 }),
    /** The day a month starts on, so a month matches the invoice. */
    cycleDay: z.number().int().min(1).max(28).default(1),
  }),
});
export type SpendSettings = z.output<typeof spendSettings.schema>;

const providerShare = z.object({ provider: z.enum(PROVIDERS), bytes: z.number(), tokens: z.number(), usd: z.number() });

export const spendReport = defineRpc({
  name: "spend.report",
  input: z.object({
    period: z.enum(PERIODS),
    /** 0 is the current period, -1 the one before. */
    offset: z.number().int().max(0),
    provider: z.enum(["all", ...PROVIDERS]),
    /** Skips the 30 second cache of the file walk. */
    refresh: z.boolean().optional(),
  }),
  output: z.object({
    label: z.string(),
    /** The first and last day of the period, as YYYY-MM-DD. */
    from: z.string(),
    to: z.string(),
    providers: z.array(
      z.object({
        provider: z.enum(PROVIDERS),
        plan: z.string(),
        bytes: z.number(),
        tokens: z.number(),
        /** The dollars of the plan this period's usage accounts for: the plan's price, prorated for a week, or 0 with no usage. */
        usd: z.number(),
        /** The plan's price for this period, whether or not anything was used. */
        planUsd: z.number(),
      }),
    ),
    projects: z.array(
      z.object({
        projectId: z.string().nullable(),
        name: z.string(),
        bytes: z.number(),
        tokens: z.number(),
        share: z.number(),
        usd: z.number(),
        byProvider: z.array(providerShare),
        workspaces: z.array(
          z.object({
            workspaceId: z.string().nullable(),
            name: z.string(),
            branch: z.string().nullable(),
            archived: z.boolean(),
            bytes: z.number(),
            tokens: z.number(),
            share: z.number(),
            usd: z.number(),
          }),
        ),
      }),
    ),
    history: z.array(
      z.object({
        label: z.string(),
        offset: z.number(),
        usd: z.number(),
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
