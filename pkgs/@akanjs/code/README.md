# @akanjs/code

[한국어](https://github.com/akan-team/akanjs/blob/main/pkgs/@akanjs/code/README.ko.md) | [Docs](https://akanjs.com/docs) | [npm](https://www.npmjs.com/package/@akanjs/code) | [CLI](https://www.npmjs.com/package/@akanjs/cli)

The coding agent behind `akan code`: its engine, the tools it is given, and its terminal UI.

`@akanjs/cli` defines the `akan code` command, but the agent and the LLM provider SDKs it needs ship here, so a
workspace that never runs `akan code` never installs them.

## Install

Install it in the workspace at exactly the version of `@akanjs/cli`:

```bash
bun add -d @akanjs/code@<akan version>
```

`akan code` names that command when the package is missing or at another version, offers to run it in a terminal,
and otherwise exits with it.

## Usage

```ts
import { CodeAgent } from "@akanjs/code";
```

`@akanjs/code` is the SDK entry for embedding the agent; importing it loads the engine. `@akanjs/code/host` is the
light entry `akan code` loads first, which starts the engine only for the mode it runs in.

The shipped akan skills stay in `@akanjs/devkit` (`@akanjs/devkit/codeAgent`), so `akan agent install` works without
this package.

## Exit codes of one run

`akan code "<prompt>"` and `akan-office "<prompt>"` exit with a code a script can read. With `--json` the same is in the
last `turn_end`.

| Code | Meaning |
| --- | --- |
| `0` | The turn finished, or ended to wait for an answer. An answer with no text is still a finished turn, and stderr says so. |
| `1` | The model call failed after its retries, the answer was cut off at the output limit, or the run could not start. stderr says which. |
| `130`, `143` | SIGINT or SIGTERM ended the run. The session is kept. |

## Office profile

`akan code --profile office` runs the agent in any folder, not only a workspace: no akan tools, no
`akan verify`, nothing asked, and nothing of the agent's own written into the folder. This package's `host/office.ts`
starts the same profile without the rest of the CLI and takes the same flags; compiled, below, it is `akan-office`:

```bash
akan-office "<prompt>" --json --session-dir <dir> --system-prompt-file <file> --model <provider>/<id>
akan-office "<prompt>" --json --session-dir <dir> --resume <session id>
akan-office --rpc --session-dir <dir>
```

`--add-dir <dir>` lets the file tools reach another directory, and `--append-system-prompt-file` adds to the
agent's instructions instead of replacing them. `turn_end` carries the turn's `usage` and, when a model call
failed, a typed `error` (`auth`, `rate_limit`, `quota`, `overloaded`, `network`, `context`, `malformed_output`,
`other`) with the upstream's HTTP `status` and `code`. SIGINT or SIGTERM ends a running turn as `aborted` and keeps
the session.

One prompt is one turn, retries included. A reply cut by the output limit is continued twice, then the turn ends
as `truncated`. A tool call written out as text is sent back once, then the turn ends with `malformed_output`.
After `--resume`, a call left without a result reads as "outcome unknown, check before relying on it".

Compaction keeps a sectioned summary, the first and latest human messages, and the files touched. The conversation
it replaced is written to `<session dir>/transcripts/<session id>/compaction-<n>.txt`, which the agent may read but
not change. Nothing deletes these files: remove the folder with the session.

## Background tasks over `--rpc`

`--subagents <n>` lets the agent run that many sub-agents at once (the office profile has none by default), and
`--subagent-budget <tokens>` caps what they spend together, `0` meaning no ceiling. `--compact-at-tokens <n>` sets
the compaction threshold in tokens instead of `--compact-at <percent>`.

`--subagent-model <provider>/<id>` runs every sub-agent on that model instead of the main session's; a custom agent
that names its own `model` keeps it. `--append-subagent-system-prompt-file <path>` adds the file's text to every
sub-agent's instructions; the main session's `--system-prompt-file` and `--append-system-prompt-file` never reach a
sub-agent. `--coordinator` leaves the main session only `task`, `task_list`, `task_message` and `task_stop`, so it
stays free to answer while the work runs; each sub-agent is still built from the whole profile, and an `explore` one
stays read-only. It needs `--subagents 1` or more.

A `task` call with `background: true` returns at once and the sub-agent keeps working after the turn ends. The main
session also gets `task_stop`, `task_message` (a running task answers between its tool calls; a finished one is
started again under the same id) and `task_list`. A sub-agent's own events never reach the stream.

| Frame | Meaning |
| --- | --- |
| `task_start { task }` | A task started, or was resumed: `task.run` counts its starts. |
| `task_end { task, status, reason?, report }` | `finished`, `failed` or `stopped`. `reason`, on a stop: `task_stop`, `abort`, `shutdown`, `unfinished_at_resume`. |
| `tasks { tasks }` | Every running task, sent on each change. |
| `turn_start { turnId, cause }` | `cause.kind`: `prompt` (with the `requestId` of the request frame), `task_end` or `task_message` (with `taskId`), `peer`, `answer`, `system`. |
| `message { role: "user", text, origin }` | Every input echoed verbatim before its turn's `turn_end`. One that arrives mid-turn joins that turn. |

A task that finishes or fails opens a turn of the main session by itself. One that was stopped does not: the main
session reads it at its next turn.

| Command | Meaning |
| --- | --- |
| `abort { all: true }` | Stops the turn and every task, then always emits `idle`. The reply lists the stopped ids. |
| `task_stop { taskId }` | Stops one task. |
| `shutdown { drain: true }` | Waits for the turn, every task and the turns they open, then exits 0. |
| `set_auto_compact { tokens }` | The threshold in tokens. |

Input that ends without a drain stops everything, as SIGINT and SIGTERM do, so a host that died leaves no task
running. `--resume` reports each task that died with the previous process as `task_end` with
`unfinished_at_resume`; such a task cannot be resumed.

Compile it into one file, which needs neither Bun nor `node_modules` where it runs, or run it from source with
`bun node_modules/@akanjs/code/host/office.ts`:

```bash
bun build --compile --splitting --minify --external react-devtools-core \
  node_modules/@akanjs/code/host/office.ts --outfile akan-office
```
