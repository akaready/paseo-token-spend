# Spend

Shows what each project's agents use, from the size of your Claude Code and Codex transcripts, as a share of your monthly plans in dollars.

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

- Its icon, its dollars, its share of the period, an estimated token count, and the size of its transcripts. A card opens to list the project's workspaces, archived ones included.
- A summary of each plan's dollars (Claude Max $200 and Codex Plus $20 to start with) and one bar of the biggest projects.
- Week and Month views with arrows to step back, an All, Claude and Codex filter, and a refresh button.
- A history of the last six months or eight weeks, split by the top projects. Tap a column to jump to that period.
- A layout for phones, with the controls at the top and refresh in Paseo's header.

A project's dollars are its share of a provider's transcript bytes in the period, times that plan's price. A week gets 7 days of the month's price. Set the prices, and the day a month starts on, under **Settings → Plugins → Spend**.

&nbsp;

## 📝 Notes

- **Estimate only.** The plugin never opens a transcript. It lists the folders Claude Code (`~/.claude/projects`, or `$CLAUDE_CONFIG_DIR`) and Codex (`~/.codex/sessions`, or `$CODEX_HOME`) keep on the daemon machine and reads each file's size and last-write time. The only content it reads is the first line of each Codex transcript, once, to learn the folder the session ran in. Nothing is sent anywhere.
- **Reads Paseo's own files** for projects, workspaces and icons (`$PASEO_HOME/projects`, default `~/.paseo/projects`), and nothing else.
- **Not exact.** A file's size says little about the tokens behind it, so token counts are bytes divided by a fixed guess and marked with "~". A long session counts in the period of its last write. Claude folders are matched to projects by name, so a folder that shares a name prefix with a project can be credited to it.
- **Providers:** Claude Code and Codex only.
- **Platforms:** the screen works on desktop, web and phone; the numbers describe the machine the daemon runs on.
