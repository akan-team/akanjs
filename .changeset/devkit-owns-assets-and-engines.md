---
"@akanjs/devkit": minor
"@akanjs/cli": minor
---

`@akanjs/devkit` now ships the scaffold templates, the guidelines, the verify scanners (`@akanjs/devkit/verify/*`)
and the workflow specs (`@akanjs/devkit/workflow/specs`), and never imports from `@akanjs/cli`; the CLI keeps the
commands, prompts and terminal output. Template imports move from `@akanjs/cli/templates/...` to
`@akanjs/devkit/templates/...`.

A workflow step carries its own `run`, so `WorkflowExecutor` takes the primitive operations instead of a step
registry, and `workflowStepKey`, `createWorkflowStepRegistry`, `WorkflowStepRegistry` and `WorkflowStepRunner` are
gone. A workflow apply with no operations reports `workflow-operations-missing` where it reported
`workflow-registry-missing`, and `workflow-step-unsupported` is no longer reported. Each MCP tool in
`@akanjs/devkit/context/akanMcpTools` carries its handler; `callAkanMcpTool` runs one through an `AkanMcpToolHost`.

The CLI's `application` area is split into `native`, `update`, `db` and `env`. Every command keeps its name, flags
and output.
