---
name: akan-code
description: "Answer a question about `akan code` itself — how to add or remove an MCP server, sign one in, switch model, fork or resume a session, what the slash commands and keys are, and where its files live. Read this before telling anyone how to use this tool."
---

# akan code — the manual

This is the tool the user is talking to right now. When they ask how to do something *with it* — rather than
with their code — answer from here, and quote the exact gesture: the slash command to type, or the file to
edit. Do not guess a command; everything this tool offers is listed below.

You cannot type a slash command yourself. They are the host's, not yours — say which one to type. You cannot
edit `mcp.json`, `.akan/code/extensions/` or anything under `~/.akan/` either: the deny list covers them, so
quote the `/mcp` command that makes the change instead. The context files and skills named below you can edit.

## MCP servers

Declared in **`~/.akan/code/mcp.json`**, which every repo reads, or in this repo's **`.akan/code/mcp.json`**,
which wins a name both declare — in the same `mcpServers` shape Claude, Cursor and VS Code already write, so a
block can be pasted across rather than translated. VS Code's `servers` spelling is read too, and
whichever key the file already uses is the one a write goes back into.

```jsonc
{
  "mcpServers": {
    "github":   { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] },
    "linear":   { "url": "https://mcp.linear.app/sse" },
    "internal": { "url": "https://…/mcp", "headers": { "x-api-key": "…" } },
    "old":      { "command": "x", "disabled": true }
  }
}
```

A `url` is an http server; anything else is a command with its argv. `env` passes variables to a stdio
server, `headers` goes on every http request (a server behind a static token needs nothing else), and
`disabled: true` keeps an entry without connecting it.

From the prompt:

```
/mcp                      what is declared, what connected, and how many tools each gave
/mcp <name>               the tools that one server published
/mcp add <name> <command> [args…]
/mcp add <name> <https://…>
/mcp add --local <name> … this repo's file only, not ~/.akan/code/mcp.json
/mcp remove <name>        this repo's file first, else ~/.akan/code/mcp.json
/mcp remove --local <name>
/mcp login <name>         OAuth, in the browser
/mcp logout <name>        forget the token, leaving the server declared
/mcp reload               reopen this session so the file takes effect
```

**A server added now is not reachable until the session reloads.** The tool allowlist is fixed when the
session is created, so `add`, `remove`, `login` and `logout` all reload by themselves — a session that has
said nothing yet has nothing on disk to reopen, and says so. After the user edits `mcp.json` by hand, `/mcp
reload` makes it take effect.

**This repo's own servers start only once the user approves them.** At start, `akan code` lists what this
repo's `.akan/code/mcp.json` would run, and the extensions in `.akan/code/extensions/`, and asks once; a yes is
remembered in `~/.akan/code/trust.json` until that content changes, and is asked again after. An extensions
folder past 10,000 files or 64 MiB, or with a link that leads out of it, is asked about at every start. With
nobody at a terminal they are not started, and `/mcp` shows `not approved`. `--trust-workspace` (`-T`) starts
them for one run without asking. Servers in `~/.akan/code/mcp.json`, where `/mcp add` writes, need no approval;
`/mcp add --local` writes this repo's file and keeps the approval it had, so a server added while that file
waits for approval waits with it.

`/mcp remove` on a name both files declare takes this repo's entry and leaves the home file's in force; its
notice says so, and running it again removes that one too.

Sign-in is discovered, not configured: the server's `401` names its resource metadata, that names the
authorization server, and most hosted servers register a client on demand — so a url is usually the whole
entry. For a provider that issues client ids by hand, add `"oauth": { "clientId": "…", "scope": "…" }`.
Tokens are stored in `~/.akan/code/mcpAuth.json` at mode 0600, never in the repo, bound to the server's origin
rather than its name — a server renamed in the file keeps its sign-in, and one moved to another url signs in
again. They are refreshed silently — at connect when one has expired, and mid-session when a server refuses one, after which the call is
retried once. When a refresh cannot fix it, `/mcp` shows `sign-in needed` and that server's tools answer with
`/mcp login <name>` until the user signs in; the sign-in reloads the session, which brings the server back.

## Sessions

Stored under `.akan/code/sessions` — project history, so a second checkout of the same repo has its own.

- `←` at the start of the prompt lists past sessions; enter reopens the chosen one.
- `akan code --resume <id>` (`-R`) reopens one from the shell.
- `/fork [name]` continues the conversation twice: the copy takes over here, and the notice names the command
  that reopens the original.
- `/name <text>` names this one, which is what the session list is read by.
- `/peers` lists other `akan code` sessions running in this workspace; `/msg <peer> <text>` hands one a
  message.
- `/clear` wipes the screen and keeps the conversation; `/compact [notes]` shortens what the model carries.
- `/autocompact <percent>` compacts on its own once the window is that full, in steps of 10 (`/autocompact 60`);
  `100` is the default, which waits until 32k remain for the reply. `akan code --compact-at 60` (`-c`) starts
  with it, and a share under the 20k every compaction keeps is refused.

## Model, effort, keys

- `/model <provider>/<id>`, e.g. `/model deepseek/deepseek-v4-pro`. `/effort <level>` for how hard it thinks.
  A `task` sub-agent starts on the model the session is on at that moment, unless `--subagent-model` names one.
- A provider is authorized by **`<PROVIDER>_API_KEY`** — `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`. The
  workspace's own `.env` is read as well as the environment, and a key found there is used for the run and
  never copied anywhere.
- Credentials and the model catalogue live in `~/.akan/code/` (`auth.json`, `models.json`), mode 0700.
  **`AKAN_CODE_HOME` moves the whole directory** — for a container with no home, or a checkout that wants its
  own. It, `AKAN_CODE_CAN_PROMPT`, the `AKAN_CODE_PROXY_*` settings and `AKAN_CODE_RPC_TOKEN_FILE` are read
  from the shell only: one a repo's `.env` names is ignored, with a warning at start.

## What the agent reads, and how to change it

- Every `AGENTS.md` / `CLAUDE.md` from the workspace root down to the working directory, `.cursorrules`, and
  any `.cursor/rules/*.mdc` that applies unconditionally (`alwaysApply: true`, or no frontmatter at all).
  Edit those to change how this agent behaves in this repo — they are the files the editor beside it reads.
- Skills: drop a `<name>/SKILL.md` into `.akan/code/skills` or `.claude/skills` (workspace), or into
  `~/.akan/code/skills` or `~/.claude/skills` (global across workspaces). Extensions: `~/.akan/code/extensions`
  (global) and `.akan/code/extensions` (workspace, loaded once the user approves them — see MCP servers).

## Keys

```
enter send · shift+enter newline · ↑↓ move (history at the edges) · ←→ move
esc interrupt · pgup/pgdn scroll · ^c quit · tab completes a slash command
@ completes a file in this repo · wheel scrolls the transcript (hold shift to select text instead)
cmd+v attaches an image from the clipboard · ^v does too, without the terminal in the way
```

Most terminals send the same byte for enter and shift+enter, so the key only arrives where the terminal can
say which was pressed. In VS Code, bind it with `workbench.action.terminal.sendSequence` and a `text` of
`"\\\u001b\r"`; iTerm2 calls the same thing "Send Text". Either spelling of that sequence works here, and
the backslash a shell would read as a line continuation never reaches the prompt.

## Starting it

```
akan code                       open the session
akan code "<prompt>"            run one turn and print the answer
akan code -i "<prompt>"         open the session with the prompt already sent
--app <name>                    narrow the agent to one app
--profile local|pod|review|web|office  what it may do (default local)
--model <provider>/<id>         --thinking, --json, --rpc, --resume <id>
--compact-at <percent>          compact once the window is this full (10, 20, … 100)
--trust-workspace               start this repo's MCP servers and extensions without asking
--no-ask-network                never ask before an unlisted host (local profile)
--no-ask-commands               run shell commands without asking (local profile)
--no-ask                        both of those at once: this session asks before nothing it runs (local profile)
--rpc-listen unix:<path>|tcp:[host:]<port>   serve the RPC wire on a socket instead of stdio
--session-dir <dir>             store sessions here, not in .akan/code/sessions (or AKAN_CODE_SESSION_DIR)
--system-prompt-file <path>     replace the agent's own instructions; --append-system-prompt-file adds to them
--add-dir <dir>                 another directory the file tools may reach; repeatable
--subagent-model <provider>/<id>   the model every sub-agent runs on
--append-subagent-system-prompt-file <path>   add to every sub-agent's instructions
--coordinator                   the session only runs sub-agents (needs --subagents), which keep every tool
--sandbox read-only|workspace-write|danger-full-access   OS sandbox for shell commands (Seatbelt / bwrap)
```

`--sandbox` wraps `bash` commands in macOS Seatbelt or Linux Bubblewrap (with `.git` read-only and credential
folders masked). On macOS a command cannot open an app, send Apple events, reach the keychain, the clipboard or the
simulators, or stop a process of yours either; it can still read from the launch service what is running. Note that host-side tools such as `akan verify` and formatters still load workspace code outside
the bash sandbox; use `--profile pod` inside a container for full isolation.

`local` runs as the user: it refuses known secret files and the home credential stores, and asks before it
runs a shell command, fetches a page from a host off a short documentation list, or runs a shell command that
reaches the network (`curl`, `ssh`, …). It is not a sandbox: it writes files in its folder unasked and may run the
project's tests, so what it writes can run. `--sandbox` limits that, and `pod` in a container isolates it. The first
line of a run says what it does unasked, asks about and refuses.

Where nobody can answer, as in a one-shot `akan code "<prompt>"` or inside a sub-agent, only the project's ordinary
work runs, and the rest is refused with a sentence naming the option that allows it (`--no-ask-commands`, or
`--no-ask-network` for a host). Ordinary work is:

- `akan` (verify, test, sync, lint, build, start, preview, `workflow`, `create-*` …), `bun test`, `bun lint` and a
  script file inside the project;
- `tsc`, `tsgo`, `eslint`, `prettier`, `oxlint`, `oxfmt`, `biome`, `vitest`, `playwright test`, `changeset status` and
  `changeset add` where a dependency installed them, with their usual options. Any other installed tool is asked about,
  since its name does not say whether it runs code, sends something out or deletes;
- a `package.json` script whose text is ordinary work, with the scripts it starts and its `pre` and `post` scripts;
- `git` that reads, stages, commits, merges or makes a branch;
- searches and filters: `rg`, `grep`, `find`, `ls`, `cat`, `sed`, `awk`, `jq`, `sort` …;
- `mkdir`, `cp`, `mv`, `tee` and `sed -i` on paths inside the project;
- `gh` that reads (`gh pr view`), `docker ps` and `docker logs`.

An approval for a shell command reads `approve? run: <command>  [y/n/a]`. `y` runs it once, `n` or esc refuses
it, and `a` runs it and stops asking until the session ends. `v` opens all of a call the prompt shows only the start
of: a long command, or what a `write` or an `edit` changes. For ordinary work `a` remembers the program, and what it
runs: allowing `git status` leaves `git diff` asked about, `bun run build` leaves `bun run seed`, `gh pr view` leaves
`gh pr merge`, and `python3 script/a.py` leaves `python3 script/b.py`. For anything else `a` remembers that exact line:
allowing `python3 -c 'print(1)'` allows no other `python3 -c`. A package script that is not ordinary work is asked about
every time, since its text can change. A line of several commands (`&&`, `;`, `|`, `$(…)`, a
subshell) runs unasked only once every command in it is allowed, and its prompt names the ones `a` would add.
`/allowed` lists what the session has allowed and `/allowed clear` forgets it. Nothing is written down: a resumed,
forked or reloaded session asks again.

Some lines are asked about every time and their prompt offers only `[y/n]`:

- a networking command: `curl`, `wget`, `nc`, `ncat`, `netcat`, `socat`, `telnet`, `ssh`, `scp`, `sftp`,
  `rsync`, `ftp`, and a redirection to or from `/dev/tcp/…` or `/dev/udp/…`;
- a command that sends something out of the machine: `git push`, `npm publish`, `pnpm publish`,
  `yarn publish`, `yarn npm`, `bun publish`, `cargo publish`, `changeset publish`, `gh api`, and a `docker` line with `push` or
  `--push` in it (`docker push`, `docker image push`, `docker build --push`);
- a command that throws work away: `rm`, `find -delete`, `git reset --hard`, `git clean`, `git restore`,
  `git checkout` other than `-b`, `git stash drop`, `git branch -D`, `akan remove-*`, `truncate`, `dd`;
- a command that runs another, or sets what a later one runs: `sudo`, `env`, `command`, `exec`, `nohup`,
  `time`, `timeout`, `nice`, `watch`, `stdbuf`, `xargs`, `sh`, `bash`, `zsh`, `dash`, `ksh`, `fish`, `eval`,
  `builtin`, `source`, `.`, `trap`, `alias`, `coproc`, `export`, `declare`, `typeset`, `readonly`, `find -exec`;
- a variable set in front of a command, other than `CI`, `NODE_ENV`, `FORCE_COLOR`, `NO_COLOR`, `TZ`, `LANG`,
  `LC_ALL`, `TERM`, `DEBUG` or `PORT` given one plain word (`CI=1 bun test` is read as `bun test`);
- a line that writes a file with `>` or `>>` (other than to `/dev/null`);
- a line the reader cannot split with confidence: a loop or `if`, backticks, a here-document, a program named
  by a variable, an option that comes out of a variable, a flag between `git` and its sub-command;
- a line that would be remembered exactly but holds a variable or does not fit the prompt.

A rule in `~/.akan/code/policy.jsonc` allows what you run often, with or without a terminal:
`{ "rules": [{ "tool": "bash", "match": "bun install", "effect": "allow" }] }`. It covers exactly that line:
`bun install --frozen-lockfile` takes a rule of its own.

`--no-ask` is `--no-ask-commands --no-ask-network` under one name, for a run where the user has decided not to
be asked: it prints one line at start saying so. It changes nothing else: the secret files stay refused, this
repo's MCP servers and extensions still wait for their own approval (`--trust-workspace`), the agent's own
questions are still asked, and the other profiles behave as they did.

A `tcp:` listener asks every connection to open with `{"auth":"<token>"}` on its first line; the token is a
fresh one in `~/.akan/code/rpc/<port>.token`, or the one in the file `AKAN_CODE_RPC_TOKEN_FILE` names.
`--no-rpc-token` drops it, and only a loopback address is bound unless `--rpc-bind-any` is given. A unix
socket is created owner-only and asks for no token.

`review` reads and never writes, loads no project context files, and keeps no session on disk. `pod` has
nobody in front of it: it cannot ask a question. MCP is off in both.

`office` runs in any folder, not only a workspace, for work on a person's documents: no akan tools, no
`akan verify`, no MCP, no sub-agents, nothing asked, and nothing of its own written into the folder. The
account's file permissions are its boundary. `@akanjs/code`'s `host/office.ts`, run with `bun` or compiled,
starts it without the rest of the CLI in about half the memory.

## The rest of the commands

`/help` prints all of this list · `/new` starts a fresh session · `/resume [query]` opens the session picker ·
`/diff` shows file changes since the last session checkpoint · `/undo` takes back what this session changed since the
last prompt, `/undo all` everybody's changes too · `/rewind [id] [all]` goes further back · `/redo` returns ·
`/status` shows session cost, context and limits · `/tasks` lists running background tasks · `/hub` (`Alt+A`) opens
the interactive sub-agent hub · `/plan [goal|off]` locks the session into read-only planning mode (writes restricted
to `.akan/code/plans/*.md` until the plan is approved or `/plan off`) · `/review` asks the current session to
review uncommitted changes read-only with `file:line` citations · `/reload` reloads MCP servers and extensions ·
`/export [path]` saves the transcript to Markdown · `/tools` what this session can call · `/agents` what a sub-agent
may be and what one may spend · `/thinking` shows or folds the reasoning · `/queue <text>` queues a follow-up prompt
after the current turn when streaming (behaves like normal input when idle; typing while streaming steers directly) ·
`/abort [all]` stops the running turn (and background tasks with `all`) · `/quit`. `^p` opens the command palette and
`^o` toggles tool output previews.
