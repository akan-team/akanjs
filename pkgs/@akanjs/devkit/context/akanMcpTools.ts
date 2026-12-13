import type { Workspace } from "../commandDecorators";
import { Prompter } from "../guideline/prompter";
import {
  createWorkflowBaselineSummary,
  toolingRolloutGate,
  type WorkflowPlan,
  type WorkflowPlanInputs,
  workflowStatus,
} from "../workflow";
import { WorkspaceGraph } from "../workspace/workspaceGraph";
import { explainAkanCommand } from "./akanCommandExplanations";
import { AkanContextAnalyzer, type AkanMcpMode } from "./akanContext";
import {
  applyFirstPolicy,
  booleanProperty,
  defaultWorkflowPlanPath,
  emptySchema,
  inspectAkanContext,
  inspectAkanContextInputSchema,
  type McpToolDefinition,
  objectProperty,
  stringArg,
  stringArrayProperty,
  stringProperty,
  workflowArtifactPath,
  workflowInputsArg,
} from "./akanMcpContract";
import { AkanMcpToolError } from "./akanMcpToolError";

export type AkanRepairKind = "generated" | "imports" | "module-shape";

export interface AkanMcpToolHost {
  listWorkflows(): unknown;
  explainWorkflow(workflow: string): unknown;
  planWorkflow(workspace: Workspace, workflow: string, inputs: WorkflowPlanInputs, out: string): Promise<WorkflowPlan>;
  applyWorkflow(workspace: Workspace, planPath: string, options: { dryRun: boolean }): Promise<Record<string, unknown>>;
  validateWorkflow(
    workspace: Workspace,
    runIdOrPlan: string,
    options: { includeBaselineDetails: boolean },
  ): Promise<unknown>;
  repair(
    workspace: Workspace,
    kind: AkanRepairKind,
    options: { app?: string; module?: string; target?: string },
  ): Promise<Record<string, unknown>>;
}

export interface AkanMcpToolCall {
  workspace: Workspace;
  args: Record<string, unknown>;
  mode: AkanMcpMode;
  host: AkanMcpToolHost;
}

export interface AkanMcpTool extends McpToolDefinition {
  handler: (call: AkanMcpToolCall) => unknown;
}

const optionalStringArg = (args: Record<string, unknown>, key: string) =>
  typeof args[key] === "string" ? args[key] : null;

const contextOf = (workspace: Workspace, args: Record<string, unknown>, includeAbstractContent = false) =>
  AkanContextAnalyzer.analyze(workspace, {
    app: optionalStringArg(args, "app"),
    module: optionalStringArg(args, "module"),
    includeAbstractContent,
  });

const moduleContextOf = async ({ workspace, args }: AkanMcpToolCall) => {
  const app = optionalStringArg(args, "app");
  const module = optionalStringArg(args, "module") ?? undefined;
  const modules = AkanContextAnalyzer.findModules(await contextOf(workspace, args, true), module, { app });
  if (app || modules.length <= 1) return modules;
  return {
    diagnostics: [
      {
        severity: "error",
        code: "module-context-ambiguous",
        message: `Multiple modules match "${module}". Re-run get_module_context with an app argument.`,
        input: "app",
      },
    ],
    candidates: modules.map((found) => ({
      app: found.sysName,
      sysType: found.sysType,
      module: found.name,
      path: found.path,
    })),
  };
};

const graphOf = async ({ workspace, args }: AkanMcpToolCall) => {
  const scope = { app: optionalStringArg(args, "app"), module: optionalStringArg(args, "module") };
  const since = optionalStringArg(args, "since");
  return since
    ? WorkspaceGraph.answerChanges(await WorkspaceGraph.changes(workspace, since), scope)
    : WorkspaceGraph.answer(await WorkspaceGraph.build(workspace), scope);
};

const guidelineOf = async (name: string) => {
  const guidelines = await Prompter.listGuidelines();
  if (!guidelines.includes(name))
    throw new AkanMcpToolError("invalidArgument", `Unknown guideline "${name}". Available: ${guidelines.join(", ")}`);
  return await Prompter.getInstruction(name);
};

const doctorWorkspaceOf = async ({ workspace, args }: AkanMcpToolCall) => {
  const runIdOrPlan = optionalStringArg(args, "runIdOrPlan");
  const result = await AkanContextAnalyzer.doctor(workspace, {
    strict: !!args.strict,
    runIdOrPlan: runIdOrPlan === null ? null : workflowArtifactPath(workspace, runIdOrPlan),
    changedFiles: Array.isArray(args.changedFiles)
      ? args.changedFiles.filter((file): file is string => typeof file === "string")
      : [],
  });
  const includeBaselineDetails = !!args.includeBaselineDetails;
  const baselineDiagnostics = result.baselineDiagnostics ?? [];
  const baselineSummary = createWorkflowBaselineSummary(
    baselineDiagnostics.map(({ severity, code, message, scope, context }) => ({
      severity,
      code,
      message,
      scope,
      context,
    })),
    { detailsIncluded: includeBaselineDetails },
  );
  if (baselineDiagnostics.length === 0) return { ...result, baselineSummary };
  return {
    ...result,
    baselineSummary,
    diagnostics: includeBaselineDetails
      ? result.diagnostics
      : result.diagnostics.filter((diagnostic) => diagnostic.scope !== "baseline"),
    baselineDiagnostics: includeBaselineDetails ? baselineDiagnostics : [],
  };
};

const planWorkflowOf = async ({ workspace, args, host }: AkanMcpToolCall) => {
  const workflow = stringArg(args, "workflow");
  const inputs = workflowInputsArg(args);
  const planPath = typeof args.out === "string" && args.out ? args.out : defaultWorkflowPlanPath(workflow, inputs);
  const plan = await host.planWorkflow(workspace, workflow, inputs, workflowArtifactPath(workspace, planPath));
  const applicable = workflowStatus(plan.diagnostics) === "passed";
  return {
    ...plan,
    planPath,
    approval: plan.approval && applicable ? { ...plan.approval, canApplyWith: { planPath } } : plan.approval,
    ...(applicable ? { next: { tool: "apply_workflow", args: { planPath } } } : {}),
    policy: applyFirstPolicy,
  };
};

const applyWorkflowOf = async ({ workspace, args, host }: AkanMcpToolCall) => {
  const planPath = stringArg(args, "planPath");
  const report = await host.applyWorkflow(workspace, workflowArtifactPath(workspace, planPath), {
    dryRun: !!args.dryRun,
  });
  const validationTarget =
    typeof report.validationTarget === "string"
      ? report.validationTarget
      : typeof report.applyReportPath === "string"
        ? report.applyReportPath
        : planPath;
  return {
    ...report,
    validationTarget,
    ...(report.status === "failed"
      ? {}
      : args.dryRun
        ? { next: { tool: "apply_workflow", args: { planPath } } }
        : { next: { tool: "run_validation", args: { runIdOrPlan: validationTarget } } }),
    policy: applyFirstPolicy,
  };
};

export const readonlyMcpTools: AkanMcpTool[] = [
  {
    name: "inspect_akan_context",
    description:
      "Read-only typed context inspection. Use question -> draft -> review -> request before source body reads; choose fieldInsertionContext for add-field evidence and escape when source body or outside evidence is required.",
    inputSchema: inspectAkanContextInputSchema,
    handler: ({ workspace, args }) => inspectAkanContext(workspace, args),
  },
  {
    name: "get_workspace_summary",
    description:
      "Legacy broad workspace summary. Prefer inspect_akan_context.workspaceOverview for typed source-body-free evidence.",
    inputSchema: emptySchema,
    handler: async ({ workspace, args }) => await contextOf(workspace, args),
  },
  {
    name: "list_apps",
    description: "List Akan apps from the workspace context without reading source bodies.",
    inputSchema: emptySchema,
    handler: async ({ workspace, args }) => (await contextOf(workspace, args)).apps,
  },
  {
    name: "list_modules",
    description: "List Akan modules across apps and libs; use inspect_akan_context.moduleContext for typed evidence.",
    inputSchema: emptySchema,
    handler: async ({ workspace, args }) => AkanContextAnalyzer.findModules(await contextOf(workspace, args)),
  },
  {
    name: "get_module_context",
    description:
      "Legacy broad module context. Pass app in monorepos; prefer inspect_akan_context.moduleContext or fieldInsertionContext for typed add-field evidence.",
    inputSchema: { type: "object", properties: { app: stringProperty, module: stringProperty }, required: ["module"] },
    handler: moduleContextOf,
  },
  {
    name: "get_graph",
    description:
      "Read-only Akan Graph from source, no dev server needed: models with their fields and relations, slices and endpoints with the guards they name (each guard keyed by the app or lib that declares it, with its scope and the comment that says what it checks), the service methods and queries each calls, the store actions that fetch them, and the components and routes that use them. A module's jobs (internal: interval, cron, timeout, initialize, destroy, process) read their schedule and server or operation modes and call service methods like endpoints do; each adaptor a service plugs (an adapt() class, or an akanjs role) is a node, a method that calls it links to it (an app service holds the fields its module's lib services plug, unless it declares the field itself), an adaptor links to the adaptors it plugs itself, a class from a package outside the workspace is adaptor:<package>:<Name>, and a role an app binds with applyAdaptor(Role, Impl) links to that implementation (binds, labelled with the app; a scope keeps its app's bindings). Each page/ file is a route (its URL pattern after the locale) or a layout, layouts wrap what they contain, and a route or layout that runs .guard() reads `guard` and links each function its guard calls; a layout's guard gates every route it wraps. A graph too large to answer unscoped drops first the routes and layouts that neither changed nor use a change; app or module brings them back. Every node and edge carries its source location. Pass app and/or module to scope a large workspace. Pass since (a git revision such as main, or HEAD for uncommitted work) for the Change Map instead: what changed since HEAD forked from it, working tree included, with each node, field and edge marked added, removed or changed, the unchanged neighbours they call or are called by, and the changed files no node covers, each marked the same way.",
    inputSchema: { type: "object", properties: { app: stringProperty, module: stringProperty, since: stringProperty } },
    handler: graphOf,
  },
  {
    name: "get_guideline",
    description: "Return an Akan agent guideline resource by name.",
    inputSchema: { type: "object", properties: { name: stringProperty }, required: ["name"] },
    handler: ({ args }) => guidelineOf(stringArg(args, "name")),
  },
  {
    name: "explain_command",
    description: "Explain one Akan CLI command and its agent-facing workflow policy.",
    inputSchema: { type: "object", properties: { command: stringProperty }, required: ["command"] },
    handler: ({ args }) => explainAkanCommand(stringArg(args, "command")),
  },
  {
    name: "doctor_workspace",
    description: "Report workspace diagnostics, optionally split into baseline and workflow scopes.",
    inputSchema: {
      type: "object",
      properties: {
        strict: booleanProperty,
        runIdOrPlan: stringProperty,
        changedFiles: stringArrayProperty,
        includeBaselineDetails: booleanProperty,
      },
    },
    handler: doctorWorkspaceOf,
  },
  {
    name: "get_validation_contract",
    description: "Return validation, artifact chain, and apply-first fallback policy.",
    inputSchema: emptySchema,
    handler: () => createAkanValidationContract(),
  },
];

export const planMcpTools: AkanMcpTool[] = [
  {
    name: "list_workflows",
    description: "List available read-only workflow specs before creating a plan.",
    inputSchema: emptySchema,
    handler: ({ host }) => host.listWorkflows(),
  },
  {
    name: "explain_workflow",
    description: "Explain one workflow's inputs, predicted changes, validation, and completion criteria.",
    inputSchema: { type: "object", properties: { workflow: stringProperty }, required: ["workflow"] },
    handler: ({ args, host }) => host.explainWorkflow(stringArg(args, "workflow")),
  },
  {
    name: "plan_workflow",
    description:
      "Create a read-only workflow plan after context inspection and return planPath, plus next.tool=apply_workflow unless a diagnostic is an error.",
    inputSchema: {
      type: "object",
      properties: { workflow: stringProperty, inputs: objectProperty, out: stringProperty },
      required: ["workflow"],
    },
    handler: planWorkflowOf,
  },
];

export const applyMcpTools: AkanMcpTool[] = [
  {
    name: "apply_workflow",
    description:
      "Apply a stored workflow plan before direct edits and return validationTarget. Unless it failed, next.tool is run_validation after an apply and apply_workflow without dryRun after a dry run.",
    inputSchema: {
      type: "object",
      properties: { planPath: stringProperty, dryRun: booleanProperty },
      required: ["planPath"],
    },
    handler: applyWorkflowOf,
  },
  {
    name: "run_validation",
    description: "Validate a plan, apply report, validationTarget, or run artifact.",
    inputSchema: {
      type: "object",
      properties: { runIdOrPlan: stringProperty, includeBaselineDetails: booleanProperty },
      required: ["runIdOrPlan"],
    },
    handler: ({ workspace, args, host }) =>
      host.validateWorkflow(workspace, workflowArtifactPath(workspace, stringArg(args, "runIdOrPlan")), {
        includeBaselineDetails: !!args.includeBaselineDetails,
      }),
  },
  {
    name: "repair_generated",
    description: "Refresh generated Akan files before direct generated-file edits.",
    inputSchema: { type: "object", properties: { app: stringProperty }, required: ["app"] },
    handler: async ({ workspace, args, host }) => ({
      ...(await host.repair(workspace, "generated", { app: stringArg(args, "app") })),
      next: { tool: "doctor_workspace", args: { strict: true } },
    }),
  },
  {
    name: "repair_imports",
    description: "Run the import repair path before manual import edits.",
    inputSchema: { type: "object", properties: { target: stringProperty }, required: ["target"] },
    handler: ({ workspace, args, host }) => host.repair(workspace, "imports", { target: stringArg(args, "target") }),
  },
  {
    name: "repair_module_shape",
    description: "Report module-shape repair actions before direct module file fixes.",
    inputSchema: {
      type: "object",
      properties: { app: stringProperty, module: stringProperty },
      required: ["app", "module"],
    },
    handler: ({ workspace, args, host }) =>
      host.repair(workspace, "module-shape", { app: stringArg(args, "app"), module: stringArg(args, "module") }),
  },
];

// `guidelineNames` fills the `get_guideline` enum; they are a filesystem listing only the caller has read.
const toolsOf = (mode: AkanMcpMode): AkanMcpTool[] =>
  mode === "readonly"
    ? readonlyMcpTools
    : mode === "plan"
      ? [...readonlyMcpTools, ...planMcpTools]
      : [...readonlyMcpTools, ...planMcpTools, ...applyMcpTools];

export const listAkanMcpTools = (
  mode: AkanMcpMode = "readonly",
  { guidelineNames = [] }: { guidelineNames?: readonly string[] } = {},
) => {
  const definitions = toolsOf(mode).map(({ handler: _handler, ...definition }): McpToolDefinition => definition);
  if (guidelineNames.length === 0) return definitions;
  return definitions.map((tool) =>
    tool.name === "get_guideline"
      ? {
          ...tool,
          description: `${tool.description ?? ""} One of: ${guidelineNames.join(", ")}.`.trim(),
          inputSchema: { ...tool.inputSchema, properties: { name: { type: "string", enum: [...guidelineNames] } } },
        }
      : tool,
  );
};

export const createAkanValidationContract = (listTools = listAkanMcpTools) => ({
  schemaVersion: 1,
  reports: ["WorkflowPlan", "WorkflowApplyReport", "WorkflowValidationRunReport", "RepairReport"],
  modes: {
    readonly: listTools("readonly").map((tool) => tool.name),
    plan: listTools("plan").map((tool) => tool.name),
    apply: listTools("apply").map((tool) => tool.name),
  },
  validationCommands: [
    "akan workflow validate <run-id-or-plan> --format json",
    "akan workflow report <run-id> --format json",
    "akan doctor --strict --format json",
  ],
  validationFailureScopes: ["workspace-config", "environment", "source-change", "unknown"],
  artifactChainFields: ["planPath", "applyReportPath", "repairReportPath", "runId", "validationTarget", "next"],
  diagnosticScopes: ["baseline", "workflow", "unknown"],
  validationStatuses: {
    sourceStatus: ["passed", "failed", "unknown"],
    workspaceStatus: ["passed", "failed", "unknown"],
    validationCommandsStatus: ["passed", "failed", "unknown"],
    baselineStatus: ["passed", "failed", "unknown"],
    overallStatus: [
      "passed",
      "failed",
      "passed-with-baseline-blockers",
      "blocked-by-workspace-config",
      "blocked-by-environment",
    ],
    baselineSummary:
      "Default MCP validation output summarizes baseline diagnostics; pass includeBaselineDetails=true for full baselineDiagnostics.",
    knownBlockers: "Repeated workspace-config/environment failures are summarized before command output.",
  },
  moduleContextInputs: {
    module: "required",
    app: "required",
  },
  generatedFreshnessStatuses: ["fresh", "stale", "missing", "unknown"],
  toolingRolloutGate,
  directEditFallbackPolicy: applyFirstPolicy,
  applyReportFields: [
    "summary",
    "appliedCommands",
    "recommendedValidationCommands",
    "commands",
    "recommendations",
    "validationTarget",
  ],
  repairCommands: [
    "akan repair generated --app <app-or-lib> --format json",
    "akan repair format --target <app-or-lib-or-pkg> --format json",
    "akan repair imports --target <app-or-lib-or-pkg> --format json",
    "akan repair dictionary --app <app-or-lib> --module <module> --format json",
    "akan repair module-shape --app <app-or-lib> --module <module> --format json",
  ],
});

export const callAkanMcpTool = async (
  workspace: Workspace,
  name: string,
  args: Record<string, unknown>,
  { mode, host }: { mode: AkanMcpMode; host: AkanMcpToolHost },
) => {
  const tool = toolsOf(mode).find((candidate) => candidate.name === name);
  if (!tool) {
    if (toolsOf("apply").some((candidate) => candidate.name === name))
      throw new AkanMcpToolError("toolUnavailable", `MCP tool "${name}" is not available in ${mode} mode.`);
    throw new AkanMcpToolError("unknownTool", `Unknown tool: ${name}`);
  }
  return await tool.handler({ workspace, args, mode, host });
};
