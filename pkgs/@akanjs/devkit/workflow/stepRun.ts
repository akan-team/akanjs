import { capitalize } from "akanjs/common";
import type { Sys, Workspace } from "../command";
import { AppExecutor, LibExecutor } from "../executors";
import { moduleComponentName, moduleSourcePaths } from "./modulePaths";
import type {
  PrimitiveWriteReport,
  WorkflowDiagnostic,
  WorkflowInputValue,
  WorkflowPlan,
  WorkflowStepResult,
} from "./types";
import { addFieldUiPolicyForType } from "./uiPolicy";

export const primitiveReportToWorkflowStepResult = (report: PrimitiveWriteReport): WorkflowStepResult => ({
  changedFiles: report.changedFiles,
  generatedFiles: report.generatedFiles,
  commands: report.validationCommands,
  diagnostics: report.diagnostics,
  recommendations: [],
  nextActions: report.nextActions,
  notes: report.notes,
});

export const workflowStringInput = (value: WorkflowInputValue | undefined) =>
  typeof value === "string" ? value : null;
export const workflowStringListInput = (value: WorkflowInputValue | undefined) =>
  Array.isArray(value) ? value.join(",") : null;
export const workflowStringArrayInput = (value: WorkflowInputValue | undefined) =>
  Array.isArray(value) ? value : null;
export const workflowBooleanInput = (value: WorkflowInputValue | undefined) =>
  typeof value === "boolean" ? value : null;

export const resolveWorkflowSys = async (workspace: Workspace, target: string | null): Promise<Sys | null> => {
  if (!target) return null;
  const [apps, libs] = await workspace.getSyss();
  if (apps.includes(target)) return AppExecutor.from(workspace, target);
  if (libs.includes(target)) return LibExecutor.from(workspace, target);
  return null;
};

export const workflowTargetMissing = (input = "app"): WorkflowDiagnostic => ({
  severity: "error",
  code: "workflow-target-missing",
  input,
  message: "Workflow target app or library was not found.",
});

export const workflowInputMissing = (input: string): WorkflowDiagnostic => ({
  severity: "error",
  code: "workflow-input-missing",
  input,
  message: `Workflow input "${input}" is required for apply.`,
});

export const workflowInputUnsupported = (input: string, message: string): WorkflowDiagnostic => ({
  severity: "error",
  code: "workflow-input-unsupported",
  input,
  message,
});

const surfaceReview = (
  plan: WorkflowPlan,
  { code, target, action, message, reason }: Record<"code" | "target" | "action" | "message" | "reason", string>,
): WorkflowStepResult => ({
  recommendations: [{ code, kind: "manual-action", target, action, confidence: "medium", message }],
  nextActions: [{ command: `akan workflow explain ${plan.workflow}`, reason }],
});

export const addFieldUiSurfaceInspection = (plan: WorkflowPlan): WorkflowStepResult => {
  const app = workflowStringInput(plan.inputs.app);
  const module = workflowStringInput(plan.inputs.module) ?? "<module>";
  const field = workflowStringInput(plan.inputs.field) ?? "<field>";
  const typeName = workflowStringInput(plan.inputs.type);
  const policy = addFieldUiPolicyForType(typeName ?? "String");
  const surfaces = workflowStringArrayInput(plan.inputs.surfaces);
  const templateRequested = surfaces?.includes("template") ?? false;
  const moduleClassName = moduleComponentName(module);
  return surfaceReview(plan, {
    code: "add-field-ui-surface-review",
    target: `${plan.targetRoot ?? (app ? `apps/${app}` : "*")}/${moduleSourcePaths(module).template}`,
    action: templateRequested
      ? `Template was requested for ${field}. If no Template file changed, users will not see the field in the form yet because the file was missing, the generated ${module}Form/Layout.Template pattern was not found, or ${policy.component} needs option binding. Add it inside Layout.Template near existing Field components.`
      : `Template was not selected, so users will not see ${field} in the form from this apply. If list/card display is needed, include ${field} in Light${moduleClassName} projection data and place it in the local Unit/View card layout.`,
    message: `Review user-visible UI for ${module}.${field}; recommended component is ${policy.component}.`,
    reason: "Review UI surface guidance before manually editing ambiguous UI files.",
  });
};

export const addMutationActionSurfaceInspection = (plan: WorkflowPlan): WorkflowStepResult => {
  const module = workflowStringInput(plan.inputs.module) ?? "<module>";
  const mutation = workflowStringInput(plan.inputs.mutation) ?? "<mutation>";
  const moduleClassName = moduleComponentName(module);
  return surfaceReview(plan, {
    code: "add-mutation-action-surface-review",
    target: `*/${moduleSourcePaths(module).util}`,
    action: `Fill the ${moduleClassName} chain method (validate, mutate, return this) and replace its transition comment. After sync, call st.do.${mutation}(id) from the control in ${moduleClassName}.Util.tsx; a second write that must land with it is another with/after entry, never a second fetch in the store action.`,
    message: `Workflow apply does not write UI code for ${module}.${mutation}; review which screen calls it.`,
    reason: "Review action surface guidance before manually editing UI files.",
  });
};

export const addSliceViewSurfaceInspection = (plan: WorkflowPlan): WorkflowStepResult => {
  const module = workflowStringInput(plan.inputs.module) ?? "<module>";
  const slice = workflowStringInput(plan.inputs.slice) ?? "<slice>";
  const moduleClassName = moduleComponentName(module);
  return surfaceReview(plan, {
    code: "add-slice-view-surface-review",
    target: `*/${moduleSourcePaths(module).zone}`,
    action: `Fill in the service query stub, name the guard and reword the dictionary entry. After sync, load fetch.init${moduleClassName}${capitalize(slice)}() in the page and pass the result to a ${moduleClassName}.Zone as an init prop.`,
    message: `Workflow apply does not write page or Zone code for ${module}.${slice}; review where the list should render.`,
    reason: "Review view surface guidance before manually editing Zone or page files.",
  });
};
