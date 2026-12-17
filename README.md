# Spend

Shows what each project's agents use, counted from your Claude Code and Codex transcripts and calibrated against your live quota, as dollars of your monthly plans.

Plugins are made with 🤍 for the Paseo community. Free to use, fork, and hack on for <a href="LICENSE" target="_blank" rel="noopener noreferrer">non-commercial use</a>.

Plug-ins take effort, hours, and credits to build. If you find them helpful for you and your workflows, a star ⭐ on the repo, a <a href="https://buymeacoffee.com/akaready" target="_blank" rel="noopener noreferrer">coffee</a> ☕, and a link back to <a href="https://akaready.com" target="_blank" rel="noopener noreferrer">@akaready</a> 🔗 all go a long way. Optional of course, but always appreciated.

Enjoy! 🙏

<p align="left">
  <a href="https://buymeacoffee.com/akaready" target="_blank" rel="noopener noreferrer">
    <img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" height="40" alt="Buy me a coffee">
  </a>
</p>

&nbsp;

## 📦 Install

Plugins run trusted, unsandboxed code, so turn them on first under **Settings → Plugins → Enable plugins**. Then:

```bash
paseo plugin install github:akaready/paseo-token-spend
```

Update it later with `paseo plugin update token-spend`.

&nbsp;

## ✨ What It Does

A Spend row in Paseo's sidebar (or **Open Spend** in the Command Center) opens a screen with one card per project:

- Its icon, the dollars it used, its share of the plan, its token count, and the provider split. A card opens to list the project's workspaces, archived ones included.
- A summary of each plan's dollars used and unspent (Claude Max 20x at $200 and Codex at $100 to start with), and one bar of the biggest projects with the unspent remainder.
- Week and Month views with arrows to step back, an All, Claude and Codex filter, and a refresh button.
- A history of the last six months or eight weeks, as used and unspent dollars. Tap a column to jump to that period.
- A layout for phones, with the controls at the top and refresh in Paseo's header.

Each message is priced at API rates for its model, and a live reading of your weekly quota (`paseo usage`) turns that weight into plan dollars: the weight of the current week divided by the share of the weekly quota used is what a full week is worth, and a month is that scaled by its days. Set the prices, and the day a month starts on, under **Settings → Plugins → Spend**.

&nbsp;

## 📝 Notes

- **Reads transcripts locally.** The plugin reads the usage lines in the transcripts Claude Code (`~/.claude/projects`, or `$CLAUDE_CONFIG_DIR`) and Codex (`~/.codex/sessions`, or `$CODEX_HOME`) keep on the daemon machine: token counts, working folder, model and time. It runs `paseo usage --json` for your weekly quota. Nothing is sent anywhere, and no credentials are read. The first scan runs in the background with progress; later scans read only what was added. Its state is kept in `$PASEO_HOME/plugin-data/token-spend` (default `~/.paseo`).
- **Reads Paseo's own files** for projects, workspaces, icons and model rates (`$PASEO_HOME`, default `~/.paseo`), and nothing else.
- **Folders:** each message's own working folder is matched to a workspace or project by path, longest first, so folders that share a name prefix are told apart.
- **Estimates:** dollars for periods without a stored quota reading are estimates, marked with "~", that borrow the recent calibration. With no reading at all, or no Paseo CLI, each plan is split by share and no unspent amount is shown.
- **Several hosts:** with Paseo on more than one machine and the same Claude and Codex accounts on each, the screen adds them up and calibrates once against the account quota, so every host shows the same totals. Each host with Spend stores one key, `token-spend.snapshot` (about 20 KB), on its oldest workspace's metadata: token counts and API-rate dollars per project and day, hourly totals for three weeks, and recent quota readings. It holds no transcript text or prompts, and any app connected to that host can read it. A host that is offline, has no Spend or has not published yet is not counted, and the dollars show as estimates with "~". The project cards list workspaces only from the host you are on. Hosts need Paseo workspace metadata support.
- **Limits:** all hosts are assumed to use the same Claude and Codex accounts. Usage outside Paseo hosts (claude.ai, other machines) draws on the same quota but is not counted. Codex history reaches back only as far as its session files exist.
- **Providers:** Claude Code and Codex only; Cursor and OpenCode are not counted.
- **Platforms:** the screen works on desktop, web and phone; the numbers cover every host that has Spend.
