---
"akanjs": minor
"@akanjs/code": minor
"@akanjs/cli": minor
"@akanjs/devkit": patch
---

feat(code): `akan code --profile office` and `akan-office` run the agent in any folder, lean and headless

`akan code` could only start at a workspace root, gave its file tools the workspace and no further, always spoke as
the akan coding agent and ran `akan verify` after a turn that wrote. That made it unusable as an agent working in a
person's ordinary document folders on a shared server. The new `office` profile starts in any folder. It has no akan
tools, no verify hook, no MCP, no sub-agents and no peer mail, never asks a question, and never downloads `rg` or `fd`
(it uses the ones on `PATH`). Its own instructions replace the engine's coding preamble.

`akan code` and the new `akan-office` command (installed by `@akanjs/code`) take these options:

- `--session-dir <dir>`, or `AKAN_CODE_SESSION_DIR`, stores sessions there instead of `.akan/code/sessions`.
- `--system-prompt-file <path>` replaces the agent's instructions, and `--append-system-prompt-file <path>` adds to them.
- `--add-dir <dir>` (repeatable) lets the file tools reach another directory.

`--resume <id>` now works with `--json` and `--rpc`, not only in the full-screen session. In `--json`, SIGINT or
SIGTERM ends the running turn as `aborted` and keeps the session, so it can be resumed. In `--rpc`, the same signals
abort the turn before the process exits. `turn_end` now carries `usage`: the turn's input, output, cache read and cache
write tokens, its catalogue cost and the model. When a model call fails, it also carries a typed `error`: `auth`,
`rate_limit`, `quota`, `overloaded`, `network`, `context` or `other`, with the upstream's HTTP `status` and error
`code` where its answer had them.

`akan-office` starts the engine without the rest of the CLI. An idle agent then takes about 110 MB instead of 175 MB,
and about 73 MB once compiled with `bun build --compile`. Three other fixes:

- A run behind `AKAN_CODE_PROXY_URL` no longer leaves a temporary directory behind.
- A profile that keeps sessions to itself no longer offers the peer-mail tools.
- The akan-only tool, preview and verify modules now load only for a profile that uses them.

Upgrade: no step is needed. In `akanjs/common`, `CodeAgentProfile.paths` gains `dirs`, the `turn_end` event gains
`usage` and `error`, and `codeAgentPresets` gains `office`.
