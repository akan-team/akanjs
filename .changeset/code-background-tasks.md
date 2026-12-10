---
"akanjs": minor
"@akanjs/code": minor
"@akanjs/cli": minor
---

feat(code): background sub-agents, with task events, stop, drain and resume on the `--rpc` wire

A `task` sub-agent ran inside the turn that started it, so a host could not keep one warm `akan code --rpc` process
answering a person while long work went on. `task` now takes `background: true`: it returns at once, the sub-agent
keeps working after the turn ends, and its report opens a turn of the main session by itself. The main session also
gets `task_stop`, `task_message` and `task_list`.

On the wire: `task_start`, `task_end` and `tasks` frames; `turn_start` carries the `cause` of the turn and every
echoed user `message` its `origin`, a prompt's with the id of its request frame; `abort { all: true }` stops the
turn and every task and always ends with `idle`; `task_stop { taskId }`; `shutdown { drain: true }` waits for the
tasks and exits 0; `get_state` lists the running tasks. `--resume` reports the tasks that died with the previous
process. Input that ends without a drain now stops the tasks too.

New start options, also on `akan-office`: `--subagents <n>` (turns sub-agents on for the office profile),
`--subagent-budget <tokens>` (`0` is no ceiling) and `--compact-at-tokens <n>`, with `set_auto_compact { tokens }`
beside it. Sub-agents are now available to a profile without the akan tools.

Upgrade: no step is needed for a host of the wire. In `akanjs/common`, the event union gains `task_start`,
`task_end` and `tasks`, so a `switch` that must be exhaustive over `CodeAgentEventBody` needs those cases;
`CodeAgentState` gains `tasks`, `CodeAgentSessionInfo` gains an optional `autoCompactTokens`, and `CodeTranscript`
gains a `tasks` getter. In `@akanjs/code`, `SubagentPool` is built with `SubagentPool.create(options)` and its
`extension()`; `SubagentPool.extensionFor(options)` still returns that extension.
