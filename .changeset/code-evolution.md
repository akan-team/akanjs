---
"akanjs": minor
"@akanjs/code": minor
"@akanjs/cli": minor
"@akanjs/devkit": minor
---

Evolve `@akanjs/code` with streaming steer vs `/queue`, enforced `profile.limits`, Hashline editing, Akan guardrails (`AkanEditGuard`, `AkanDynamicRules`, `AkanTtsr`), prompt-cache-aware context pruning, claim-receipt & loop detection, Shadow Git checkpoints (`/diff`, `/undo`, `/redo`, `/rewind`) & TUI UX upgrades, read-only Plan Mode, Subagent Catalog routing, OS Sandbox (`--sandbox`) & Policy Engine, MCP resources/prompts pagination & OAuth scope handling, and FTS5 session search.

### Upgrade note (`@akanjs/code/wire`)

- `CodeAgentCommand` widens the wire union with `set_effort`, `set_name`, `catalogue`, `sessions`, and `mcp_status`, and makes `fork` accept optional `entryId`/`name`. Switch consumers exhausting `CodeAgentCommand` should handle or ignore the new variants.
- `CodeAgentProfile` adds an optional `sandbox?: CodeAgentSandboxPolicy` (`"read-only" | "workspace-write" | "danger-full-access"`).
- `AKAN_CODE_SANDBOX`, `AKAN_CODE_SANDBOX_ALLOW_FALLBACK` and `AKAN_CODE_PERSIST_APPROVALS` are read from the shell only, like the proxy settings: a repository's own `.env` file that names one is ignored, and the start warning says so. Export them in your shell.
