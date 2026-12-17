Spend shows what each project's agents use, as dollars of your monthly plans. A Spend row in Paseo's sidebar (or "Open Spend" in the Command Center) opens a screen with one card per project: its icon, the dollars it used, its share of the plan, its token count, and the provider split. A card opens to list the project's workspaces, archived ones included. The summary shows how much of each plan is used and how much is unspent.

How it works:

- The plugin reads the token counts that Claude Code and Codex write into their transcripts on the daemon machine, and runs `paseo usage` locally for your live weekly quota. It uses only the usage numbers, the working folder, the model and the time of each message, and nothing is sent anywhere. The first scan reads every transcript in the background and shows its progress; later ones read only what was added.
- Each message is priced at API rates for its model, with cache reads and writes at their own rates, so a project's weight is what its usage would cost per token. Weights are turned into plan dollars by the quota: the weight of this week's usage divided by the share of the weekly quota used gives what a full week is worth, and a month is that scaled by its days. A project's dollars are its weight over that capacity times the plan's price.
- Claude is Max 20x at $200 a month for all history, and Codex starts at $100 (set it under Settings > Plugins > Spend). Over the plan, the screen shows the real percentage and a full bar.
- A message's working folder is matched to Paseo's workspaces, then project roots, longest path first. Anything that matches neither is listed as Outside Paseo.
- The header has a Week and Month switch, arrows to step back through periods, an All, Claude and Codex filter, and a refresh button. History at the bottom shows the last six months or eight weeks as used and unspent dollars; tapping a column jumps to that period.
- On a phone the controls sit at the top of the page and refresh moves into Paseo's header.

Setup: under Settings > Plugins > Spend, set each plan's monthly price (0 leaves that provider out) and the day a month starts on, so a month matches your invoice.

Limits: usage outside this Mac (claude.ai, other machines) draws on the same quota but is not counted. Codex history reaches back only as far as its session files exist. Dollars for periods without a stored quota reading are estimates, marked with "~", borrowing the recent calibration. Until a quota reading exists, or when the Paseo CLI cannot be found, each plan is split by share and no unspent amount is shown. Cursor and OpenCode are not counted.
