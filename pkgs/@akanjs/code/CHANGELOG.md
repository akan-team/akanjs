# @akanjs/code

## 3.4.0

### Minor Changes

- The agent runs in any folder on the `office` profile, keeps sub-agents working in the background, and recovers from a cut reply, a broken tool call and a poor compaction summary.

  - **`office` profile.** `akan code --profile office` and the new `host/office.ts` entry start the agent in any folder with no akan tools, verify hook, MCP, sub-agents or peer mail. It never asks a question, uses the `rg` and `fd` on `PATH`, and its own instructions replace the coding preamble. `--session-dir` (or `AKAN_CODE_SESSION_DIR`), `--system-prompt-file`, `--append-system-prompt-file` and `--add-dir` place its sessions, instructions and reachable folders. `host/office.ts` starts the engine without the rest of the CLI: an idle agent takes about 110 MB instead of 175 MB, and about 73 MB compiled with `bun build --compile`.
  - **Background sub-agents.** `task` takes `background: true`: it returns at once, the sub-agent works on after the turn ends, and its report opens a turn of the main session. The main session gets `task_stop`, `task_message` and `task_list`. On the `--rpc` wire: `task_start`, `task_end` and `tasks` frames, `turn_start` with the `cause` of the turn, an `origin` on every echoed user message, `abort { all: true }`, `task_stop { taskId }`, `shutdown { drain: true }`, and the running tasks in `get_state`. `--subagents <n>` turns sub-agents on for the office profile, with `--subagent-budget <tokens>` and `--compact-at-tokens <n>` beside it.
  - **Turns.** A prompt is one `turn_start`/`turn_end` pair through retries, overflow recovery and continuation. A reply cut by the output limit is continued up to twice, then ends as `truncated`. Broken tool arguments get a one-line diagnosis, and a tool call written out as text is sent back once, then ends the turn as `malformed_output`. `turn_end` carries `usage` and, when a model call fails, a typed `error` (`auth`, `rate_limit`, `quota`, `overloaded`, `network`, `context`, `other`).
  - **Sessions.** `--resume <id>` works with `--json` and `--rpc`, and reports the tasks that died with the previous process; a call left without a result reads as "outcome unknown". In `--json`, SIGINT or SIGTERM ends the turn as `aborted` and keeps the session. Compaction asks for fixed sections, rejects a short summary, retries, then falls back to a mechanical one, keeps the first human message and recent ones verbatim, and writes the conversation it replaced to `<session dir>/transcripts/<session id>/compaction-<n>.txt`.

  - **Images.** `CodeAgentSessionInfo` carries `canSeeImages`, sent with every `session` frame, a model switch included, so a host knows whether an image it hands over reaches the model or a placeholder line. It is absent from an older engine. `akan code` no longer keeps its own list of models the catalogue wrongly declares text-only; correct an entry with a `modelOverrides` `input` (`["text", "image"]`) in `$AKAN_CODE_HOME/models.json`. A compiled `akan-office` reads images on a machine other than the one that built it: the image codec's wasm is compiled into the binary, so a `photon_rs_bg.wasm` copied next to it is no longer needed.

  **Upgrading.** No step for a host of the wire. `SubagentPool` is built with `SubagentPool.create(options)` and its `extension()`; `SubagentPool.extensionFor(options)` still returns that extension.

### Patch Changes

- Updated dependencies
  - akanjs@3.4.0
  - @akanjs/devkit@3.4.0

## 3.3.0

### Minor Changes

- 0c6dc44: The `akan code` agent ships as `@akanjs/code`, so a workspace that never runs `akan code` installs no LLM provider SDKs.

  - `akan code` stays a CLI command. It loads `@akanjs/code` from the workspace, then from the CLI's own install, and only at exactly the CLI's version; when it is missing it names the command to run (`bun add -d @akanjs/code@<version>`), and offers to run it in a terminal. `akan update` pins it with the other Akan packages.
  - `@akanjs/code` is the SDK entry the `@akanjs/cli/code` subpath was, and `@akanjs/code/host` the light entry `akan code` loads first. The engine exports leave `@akanjs/devkit/codeAgent`, which keeps the shipped skills and `akanCodePaths`.
  - On the `local` profile a session asks before it runs a shell command: `approve? run: <command>  [y/n/a]`, where `a` stops asking about that command until the session ends (`/allowed` lists them, `/allowed clear` forgets them). A networking command, one that sends something out of the machine, `rm` and a line that cannot be split into its commands are asked about every time. `--no-ask-commands` runs commands unasked, and `--no-ask` drops the network questions too.
  - A program that drives `akan code --rpc` receives an `approval` event for each command, with `remember: string[]` when the session answer is offered, and answers `{ "type": "approve", "approvalId": …, "approved": true, "remember": "session" }`.

### Patch Changes

- Updated dependencies [0c6dc44]
  - akanjs@3.3.0
  - @akanjs/devkit@3.3.0
