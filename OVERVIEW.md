Spend shows what each project's agents use, as a share of your monthly plans in dollars. A Spend row in Paseo's sidebar (or "Open Spend" in the Command Center) opens a screen with one card per project: its icon, its dollars, its share of the period, an estimated token count, and how big its transcripts are. A card opens to list the project's workspaces, archived ones included.

How it works:

- The plugin never opens a transcript. It lists the transcript folders that Claude Code and Codex keep on the daemon machine and reads each file's size and last-write time, nothing else. The one exception is the first line of each Codex transcript, read once to learn which folder the session ran in. Nothing is sent anywhere.
- A file's size is its weight, and its last-write day is its period. A project's share is its bytes over all bytes for that provider in the period, and its dollars are that share of the plan: Claude Max at $200 and Codex Plus at $20 to start with. A week gets 7 days of the month's price. Tokens are bytes divided by a fixed guess per provider, so every figure is marked with "~".
- Claude folders are matched to projects by name: Paseo's workspace folders, then project roots, longest match first. Anything that matches neither is listed as Outside Paseo.
- The header has a Week and Month switch, arrows to step back through periods, an All, Claude and Codex filter, and a refresh button. The summary shows each plan's dollars and one bar of the biggest projects. History at the bottom shows the last six months or eight weeks, split by their top projects; tapping a column jumps to that period.
- On a phone the controls sit at the top of the page and refresh moves into Paseo's header.

Setup: under Settings > Plugins > Spend, set each plan's monthly price (0 leaves that provider out) and the day a month starts on, so a month matches your invoice.

Limits: this is an estimate, not an exact count. A long session counts in the period of its last write, and a file's size says little about the tokens behind it. Only Claude Code and Codex are counted; other providers are not. Claude folders that share a name prefix with a project can be credited to it. The files are read on the daemon's machine, so the numbers describe that machine's agents.
