import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { isRecord } from "akanjs/common";
import type { Workspace } from "../commandDecorators";
import type {
  InspectAkanContextProps,
  InspectAkanContextRequest,
  InspectAkanContextResult,
  WorkflowPlanInputs,
} from "../workflow";
import type { AkanModuleContext } from "./akanContext";
import { AkanContextInspection } from "./akanContextInspection";
import { AkanMcpToolError } from "./akanMcpToolError";

export { inspectDiagnostic, moduleCandidate, moduleEvidence } from "./akanContextInspection";

export type McpToolDefinition = {
  name: string;
  description?: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
};

export const emptySchema = { type: "object" as const, properties: {} };
export const stringProperty = { type: "string" };
export const booleanProperty = { type: "boolean" };
export const objectProperty = { type: "object", additionalProperties: true };
export const stringArrayProperty = { type: "array", items: stringProperty };
const inspectAkanContextRequestTypes = [
  "workspaceOverview",
  "moduleContext",
  "fieldInsertionContext",
  "workflowDiagnostics",
  "escape",
] as const;
const inspectAkanContextRequestTypeProperty = { type: "string", enum: inspectAkanContextRequestTypes };
const inspectAkanContextRequestBranches = [
  {
    type: "object",
    properties: { type: { const: "workspaceOverview" } },
    required: ["type"],
  },
  {
    type: "object",
    properties: { type: { const: "moduleContext" }, app: stringProperty, module: stringProperty },
    required: ["type", "app", "module"],
  },
  {
    type: "object",
    properties: {
      type: { const: "fieldInsertionContext" },
      app: stringProperty,
      module: stringProperty,
      field: stringProperty,
      fieldType: stringProperty,
    },
    required: ["type", "app", "module", "field", "fieldType"],
  },
  {
    type: "object",
    properties: { type: { const: "workflowDiagnostics" }, runIdOrPlan: stringProperty },
    required: ["type", "runIdOrPlan"],
  },
  {
    type: "object",
    properties: { type: { const: "escape" }, reason: stringProperty, nextStep: stringProperty },
    required: ["type", "reason"],
  },
];
export const inspectAkanContextInputSchema = {
  type: "object" as const,
  properties: {
    question: {
      ...stringProperty,
      description: "The user-facing question the agent is trying to answer before reading source bodies.",
    },
    draft: {
      type: "object",
      properties: {
        reason: stringProperty,
        type: inspectAkanContextRequestTypeProperty,
      },
      required: ["reason", "type"],
    },
    review: {
      ...stringProperty,
      description: "A short self-review explaining why this minimal request is sufficient.",
    },
    request: {
      type: "object",
      properties: {
        type: inspectAkanContextRequestTypeProperty,
        app: stringProperty,
        module: stringProperty,
        field: stringProperty,
        fieldType: stringProperty,
        runIdOrPlan: stringProperty,
        reason: stringProperty,
        nextStep: stringProperty,
      },
      required: ["type"],
      oneOf: inspectAkanContextRequestBranches,
    },
  },
  required: ["question", "draft", "review", "request"],
};

const slugPart = (value: unknown) =>
  typeof value === "string"
    ? value
        .trim()
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase()
    : "";

const optionalString = (args: Record<string, unknown>, key: string) => {
  const value = args[key];
  return typeof value === "string" && value ? value : undefined;
};

const isInspectAkanContextRequestType = (value: unknown): value is InspectAkanContextRequest["type"] =>
  typeof value === "string" && inspectAkanContextRequestTypes.includes(value as InspectAkanContextRequest["type"]);

export const parseJsonOutput = (output: string) => JSON.parse(output) as unknown;

const workflowArtifactDir = ".akan/workflows";
const workflowRunIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const isInside = (base: string, target: string) => {
  const relative = path.relative(base, target);
  return !!relative && !relative.startsWith("..") && !path.isAbsolute(relative);
};

const hasEntry = (filePath: string) => {
  try {
    lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
};

const realPathOfNearest = (filePath: string) => {
  const rest: string[] = [];
  let current = filePath;
  while (!hasEntry(current) && path.dirname(current) !== current) {
    rest.unshift(path.basename(current));
    current = path.dirname(current);
  }
  return path.join(realpathSync(current), ...rest);
};

const staysInside = (workspaceRoot: string, root: string, resolved: string) => {
  try {
    const realRoot = realPathOfNearest(root);
    return isInside(realPathOfNearest(workspaceRoot), realRoot) && isInside(realRoot, realPathOfNearest(resolved));
  } catch {
    return false;
  }
};

//? An MCP caller acts on text it was shown, so the plans and reports it names stay in the workspace's workflow folder.
export const workflowArtifactPath = (workspace: Workspace, filePath: string) => {
  const root = path.resolve(workspace.workspaceRoot, workflowArtifactDir);
  const resolved =
    workflowRunIdPattern.test(filePath) && !filePath.endsWith(".json")
      ? path.join(root, "runs", `${filePath}.json`)
      : path.resolve(workspace.workspaceRoot, filePath);
  if (!isInside(root, resolved) || !staysInside(workspace.workspaceRoot, root, resolved))
    throw new AkanMcpToolError(
      "invalidArgument",
      `MCP workflow files live under ${workflowArtifactDir}/ of the workspace, not ${JSON.stringify(filePath)}.`,
    );
  return resolved;
};

export const defaultWorkflowPlanPath = (workflow: string, inputs: WorkflowPlanInputs) => {
  const slug = [
    slugPart(workflow),
    slugPart(inputs.app),
    slugPart(inputs.module),
    slugPart(inputs.field),
    slugPart(inputs.scalar),
    slugPart(inputs.surface),
    slugPart(inputs.mutation),
    slugPart(inputs.slice),
    slugPart(inputs.query),
    slugPart(inputs.to),
  ]
    .filter(Boolean)
    .join("-");
  return `.akan/workflows/plans/${slug || "workflow-plan"}.json`;
};

export const applyFirstPolicy = {
  mode: "apply-first",
  directSourceEdits: "fallback-only",
  applyRequiredWhen: ["plan_workflow returns next.tool=apply_workflow"],
  approvalMeaning:
    "requiresApproval is an agent/user review signal before apply_workflow mutates files; it is not a separate MCP permission gate.",
  validationRequiredAfterApply: ["validationTarget", "applyReportPath"],
  fallbackAllowedWhen: [
    "list_workflows and explain_workflow show no matching workflow",
    "apply_workflow reports unsupported/no-op/failed diagnostics that require manual action",
    "recommendations include manual-action follow-up after workflow apply and repairs",
  ],
  baselineDiagnosticsPolicy: "Do not fix unrelated baselineDiagnostics unless the user asks.",
};

export const stringArg = (args: Record<string, unknown>, key: string) => {
  const value = args[key];
  if (typeof value !== "string" || !value)
    throw new AkanMcpToolError("invalidArgument", `MCP tool argument "${key}" is required.`);
  return value;
};

export const workflowInputsArg = (args: Record<string, unknown>) => {
  const value = args.inputs;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as WorkflowPlanInputs;
};

export const inspectAkanContextPropsArg = (args: Record<string, unknown>): InspectAkanContextProps => {
  const question = stringArg(args, "question");
  const review = stringArg(args, "review");
  if (!isRecord(args.draft)) throw new AkanMcpToolError("invalidArgument", 'MCP tool argument "draft" is required.');
  if (!isRecord(args.request))
    throw new AkanMcpToolError("invalidArgument", 'MCP tool argument "request" is required.');
  if (!isInspectAkanContextRequestType(args.draft.type)) {
    throw new AkanMcpToolError(
      "invalidArgument",
      'MCP tool argument "draft.type" must be a supported inspect_akan_context request type.',
    );
  }
  if (!isInspectAkanContextRequestType(args.request.type)) {
    throw new AkanMcpToolError(
      "invalidArgument",
      'MCP tool argument "request.type" must be a supported inspect_akan_context request type.',
    );
  }
  const base = { question, draft: { reason: stringArg(args.draft, "reason"), type: args.draft.type }, review };
  const request = args.request;
  if (request.type === "workspaceOverview") return { ...base, request: { type: request.type } };
  if (request.type === "moduleContext")
    return {
      ...base,
      request: { type: request.type, app: stringArg(request, "app"), module: stringArg(request, "module") },
    };
  if (request.type === "fieldInsertionContext")
    return {
      ...base,
      request: {
        type: request.type,
        app: stringArg(request, "app"),
        module: stringArg(request, "module"),
        field: stringArg(request, "field"),
        fieldType: stringArg(request, "fieldType"),
      },
    };
  if (request.type === "workflowDiagnostics")
    return { ...base, request: { type: request.type, runIdOrPlan: stringArg(request, "runIdOrPlan") } };
  return {
    ...base,
    request: { type: "escape", reason: stringArg(request, "reason"), nextStep: optionalString(request, "nextStep") },
  };
};

export const expectedFieldInsertionFiles = (module: AkanModuleContext) => {
  const sourceFiles = [`${module.name}.constant.ts`, `${module.name}.dictionary.ts`];
  const uiFiles = module.files.filter((file) => file.endsWith(".tsx"));
  return [...sourceFiles, ...uiFiles].map((file) => ({
    path: `${module.path}/${file}`,
    present: module.files.includes(file),
  }));
};

export const inspectAkanContext = async (
  workspace: Workspace,
  args: Record<string, unknown>,
): Promise<InspectAkanContextResult> => {
  const props = inspectAkanContextPropsArg(args);
  const inspection = new AkanContextInspection(workspace, props);
  const { request } = props;
  if (request.type === "escape") return inspection.escape(request);
  if (request.type === "workflowDiagnostics")
    return await inspection.workflowDiagnostics(request, workflowArtifactPath(workspace, request.runIdOrPlan));
  if (request.type === "workspaceOverview") return await inspection.workspaceOverview();
  if (request.type === "moduleContext") return await inspection.moduleContext(request);
  return await inspection.fieldInsertionContext(request);
};
