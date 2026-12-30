import { addSliceViewSurfaceInspection, primitiveReportToWorkflowStepResult, workflowStringInput } from "../stepRun";
import type { WorkflowSpec } from "../types";
import { baseValidation, inspectModuleStep, moduleInput, syncGeneratedStep, sysInputs, validateTarget } from "./shared";

export const addSliceWorkflowSpec: WorkflowSpec = {
  schemaVersion: 1,
  name: "add-slice",
  description: "Plan a list/query slice across data access, signal, and view surfaces.",
  whenToUse: "Use when the user asks for a filtered list, tab, segment, or reusable query slice.",
  inputs: {
    ...sysInputs,
    ...moduleInput,
    slice: { type: "string", required: true, description: "Slice or query name." },
  },
  optionalSurfaces: {
    service: "include",
    signal: "include",
    zone: "infer",
    page: "infer",
    dictionary: "include",
  },
  steps: [
    inspectModuleStep("Read existing query, slice, zone, and page loading patterns."),
    {
      id: "update-service-query",
      title: "Update service query",
      tool: "updateServiceSlice",
      description: "Plan the query helper or filter handling.",
      run: async (plan, { addSlice }) =>
        primitiveReportToWorkflowStepResult(
          await addSlice({
            app: workflowStringInput(plan.inputs.app),
            module: workflowStringInput(plan.inputs.module),
            slice: workflowStringInput(plan.inputs.slice),
          }),
        ),
    },
    {
      id: "update-signal-slice",
      title: "Update signal slice",
      tool: "updateSignalSlice",
      description: "Plan the signal slice contract.",
    },
    {
      id: "connect-view-surfaces",
      title: "Connect view surfaces",
      tool: "connectSliceSurfaces",
      description: "Plan optional Zone and page loader changes.",
      run: async (plan) => addSliceViewSurfaceInspection(plan),
    },
    syncGeneratedStep("Refresh generated files after slice changes."),
    validateTarget,
  ],
  predictedChanges: [
    {
      target: "*/lib/<module>/<module>.service.ts",
      action: "modify",
      applyScope: "auto",
      reason: "Query helper method stub is added, unless the document has a filter query of that name.",
    },
    {
      target: "*/lib/<module>/<module>.signal.ts",
      action: "modify",
      applyScope: "auto",
      reason: "Signal slice entry is added.",
    },
    {
      target: "*/lib/<module>/<module>.dictionary.ts",
      action: "modify",
      applyScope: "auto",
      reason: "Slice label is added.",
    },
    {
      target: "*/lib/<module>/<Module>.Zone.tsx",
      action: "modify",
      applyScope: "manual-review",
      reason: "Zone may connect slice state.",
    },
    { target: "*/lib/sig.ts", action: "sync", reason: "Generated signal barrel may change after sync." },
  ],
  validation: baseValidation,
  completionCriteria: [
    "Slice query and signal shape align.",
    "Optional view surfaces are planned.",
    "Validation passes.",
  ],
};
