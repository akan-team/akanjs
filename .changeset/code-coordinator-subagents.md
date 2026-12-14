---
"@akanjs/code": minor
"@akanjs/cli": minor
---

`akan code` and `akan-office` take three sub-agent flags. `--subagent-model <provider>/<id>` runs every sub-agent on that model instead of the main session's (a custom agent that names its own `model` keeps it), and a model nobody serves is refused at start. `--append-subagent-system-prompt-file <path>` adds the file's text to every sub-agent's instructions, which the main session's `--system-prompt-file` and `--append-system-prompt-file` never reached. `--coordinator` gives the main session's model only `task`, `task_list`, `task_message` and `task_stop`, while each sub-agent is still built from the whole profile, so a front session on a small model can hand work to `code` sub-agents with every tool; an `explore` sub-agent stays read-only, and `--coordinator` without `--subagents` is refused.
