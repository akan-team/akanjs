---
"akanjs": minor
"@akanjs/code": minor
"@akanjs/cli": minor
"@akanjs/devkit": minor
---

Evolve `akan code` across core safeguards, editing reliability, context engineering, checkpointing, TUI UX, multi-agent orchestration, sandboxing, code intelligence, extensibility, and IDE/platform integration.

**Upgrading.** `CodeAgentCommand` widens `fork` (`entryId` optional, `name` optional) and adds `set_effort`, `set_name`, `catalogue`, `sessions`, and `mcp_status`. `CodeAgentProfile` adds an optional `sandbox?: CodeAgentSandboxPolicy` field. Existing hosts and profiles need no changes.
