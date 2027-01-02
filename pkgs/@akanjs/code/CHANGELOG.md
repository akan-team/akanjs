# @akanjs/code

## 4.0.11

### Patch Changes

- Updated dependencies [30effd7]
  - akanjs@4.0.11
  - @akanjs/devkit@4.0.11

## 4.0.10

### Patch Changes

- Updated dependencies [b4e4181]
  - akanjs@4.0.10
  - @akanjs/devkit@4.0.10

## 4.0.9

### Patch Changes

- Updated dependencies [3c5191e]
  - akanjs@4.0.9
  - @akanjs/devkit@4.0.9

## 4.0.8

### Patch Changes

- Updated dependencies [cf66c8b]
  - akanjs@4.0.8
  - @akanjs/devkit@4.0.8

## 4.0.7

### Patch Changes

- Updated dependencies [0c3db99]
  - akanjs@4.0.7
  - @akanjs/devkit@4.0.7

## 4.0.6

### Patch Changes

- Updated dependencies [68fe8df]
  - akanjs@4.0.6
  - @akanjs/devkit@4.0.6

## 4.0.5

### Patch Changes

- Updated dependencies [53d80be]
  - akanjs@4.0.5
  - @akanjs/devkit@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [76f396f]
  - akanjs@4.0.4
  - @akanjs/devkit@4.0.4

## 4.0.3

### Patch Changes

- ffbae4e: - An approval in `akan code` shows all it covers: the start of a command, a file or an edit with the number of lines left, and `v` opens the rest. A host over `--rpc` finds it in `request.input` of the `approval` frame.
  - A write you approve in the `web` profile runs. An approval stands for the one call it was asked about, once.
  - A stdio MCP server that ended says why, also when it ended before a request reached it.
- Updated dependencies [ffbae4e]
  - akanjs@4.0.3
  - @akanjs/devkit@4.0.3

## 4.0.2

### Patch Changes

- Updated dependencies [e9f477a]
  - akanjs@4.0.2
  - @akanjs/devkit@4.0.2

## 4.0.1

### Patch Changes

- Updated dependencies [b9eba2b]
  - akanjs@4.0.1
  - @akanjs/devkit@4.0.1

## 4.0.0

### Major Changes

- 07596d5: The agent lints and formats through Bun, as the workspace does in 4.0, and runs on pi 1.10.0. It needs Bun 1.5 or later.
  - **Lint and format.** After an edit the agent's file is formatted with `bun fmt`, and the errors `bun lint` reports in it are appended to the tool result. Biome is no longer used.
  - **Runtime.** The agent runtime moves from pi 1.5.2 to 1.10.0, which takes the fixed `cross-spawn` and `minimatch`. The `find` tool now reads a pattern with a `/` relative to the folder it searches (`**/src/*.ts` matches at any depth).
  - **Upgrading on Windows.** An MCP server whose `command` carries its arguments must list them in `args` instead.
  - **Smaller package.** It is published without its own tests: 159 files and 1.13 MB unpacked become 110 and 0.68 MB.

### Patch Changes

- Updated dependencies [07596d5]
  - akanjs@4.0.0
  - @akanjs/devkit@4.0.0

## 3.5.0

### Minor Changes

- 2eccc94: The agent runs under an OS sandbox, plans before it edits, keeps checkpoints of its work and can hand everything to sub-agents; its wire is a browser-safe entry of its own.
  - **Sandbox and policy.** `--sandbox` (`read-only`, `workspace-write`, `danger-full-access`, also `CodeAgentProfile.sandbox`) runs bash under Seatbelt on macOS and bwrap on Linux, with a policy engine deciding what asks for approval. A sandboxed session runs `akan verify` under the same sandbox, passes commands an allowlisted environment so provider keys do not reach them, and hides `~/.ssh`, `~/.aws`, `~/.kube`, `~/.npmrc`, `~/.gnupg`, `~/.config/gh`, `~/.config/gcloud` and the profile's own deny list. `apply_workflow`, `run_validation`, `repair_generated` and `repair_imports` run inside the agent's process, so they ask for approval under `commands`, `writes` and `all`. `AKAN_CODE_SANDBOX`, `AKAN_CODE_SANDBOX_ALLOW_FALLBACK` and `AKAN_CODE_PERSIST_APPROVALS` are read from the shell only: a repository's `.env` that names one is ignored, with a warning at start.
  - **Editing and guardrails.** Hashline editing, `AkanEditGuard`, `AkanDynamicRules` and `AkanTtsr`, claim receipts and loop detection, and context pruning that keeps the prompt cache. A turn is judged by the content of the files it changed, so re-editing a file already modified before the turn triggers the verify, dev-log and preview checks.
  - **Plan mode and checkpoints.** A read-only plan mode, and shadow-git checkpoints behind `/diff`, `/undo`, `/redo` and `/rewind`. Streaming steer and `/queue` are separate, `profile.limits` is enforced, and sessions are searchable through FTS5.
  - **Sub-agents.** A sub-agent catalogue routes `task` calls. `--subagent-model <provider>/<id>` runs every sub-agent on that model, `--append-subagent-system-prompt-file <path>` adds text to every sub-agent's instructions, and `--coordinator` gives the main session only `task`, `task_list`, `task_message` and `task_stop` while each sub-agent keeps the whole profile; `--coordinator` without `--subagents` is refused.
  - **MCP.** Resources and prompts are paginated and OAuth scopes are handled. Signing in refuses a protected-resource document that names another resource (RFC 9728 §3.3) and an authorization-server document whose issuer is not the one asked about (RFC 8414 §3.3), ignores a `resource_metadata` url on another origin, and reads a Streamable HTTP answer by its request id.
  - **`@akanjs/code/wire`.** The code-agent wire and profile types and helpers (`CodeTranscript`, `CodeAgentEvent`, `CodeAgentCommand`, `CodeAgentFrame`, `CodeAgentProfile`, `codeAgentPresets` and the rest) are imported from this browser-safe entry instead of `akanjs/common`. `CodeAgentCommand` gains `set_effort`, `set_name`, `catalogue`, `sessions` and `mcp_status`, and `fork` takes optional `entryId` and `name`: a `switch` that exhausts the union handles or ignores them.
  - **API changes.** `AkanEditScope.baseline(cwd)` is `AkanEditScope.snapshot(cwd)` and `since(cwd, before)` takes that snapshot; a `TurnFeedbackSource`'s `observe(edits)` receives the turn's edit scope; `TurnFeedback` takes `cwd`, and `DevLogFeedback` and `PreviewFeedback` no longer do. A `CodeTuiCommand` carries its own `run`, and `@akanjs/code/host` exports `officeFlags`.
  - **Fixes.** Commands the agent runs in their own process group end when `akan code` is stopped by SIGTERM, SIGHUP or SIGINT, and a command that left a background process holding its output open no longer keeps the call waiting after its timeout. On macOS the sandbox allows writes to `/dev/null`, `/dev/zero`, `/dev/tty`, `/dev/fd/*` and, in `workspace-write`, the user's temporary folder, so a `2>/dev/null` redirection and Apple's `git` work. The "No API key configured" message names the right variable for a provider with a dash in its id, and the workspace `.env` is read as Bun reads it.

### Patch Changes

- Updated dependencies [2eccc94]
  - akanjs@3.5.0
  - @akanjs/devkit@3.5.0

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
