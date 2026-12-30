import {
  addFieldUiSurfaceInspection,
  primitiveReportToWorkflowStepResult,
  workflowBooleanInput,
  workflowStringArrayInput,
  workflowStringInput,
  workflowStringListInput,
} from "../stepRun";
import type { WorkflowSpec } from "../types";
import { baseValidation, inspectModuleStep, moduleInput, syncGeneratedStep, sysInputs, validateTarget } from "./shared";

export const addFieldWorkflowSpec: WorkflowSpec = {
  schemaVersion: 1,
  name: "add-field",
  description: "Plan a field addition across domain and selected UI surfaces.",
  whenToUse: "Use when the user asks to add a new field to an existing domain module.",
  inputs: {
    ...sysInputs,
    ...moduleInput,
    field: { type: "string", required: true, description: "Name of the field to add." },
    type: {
      type: "string",
      required: true,
      description:
        "Field type: a built-in or akanjs/base type, or a scalar or model of the target by class name, which apply imports; name a model as Light<Model> unless the whole document has to come along. Use Int for integer fields or Float for decimal fields; do not use Number.",
    },
    values: { type: "string-list", description: "Comma-separated enum values when type is enum." },
    default: {
      type: "string",
      description:
        "Optional default value. plan/apply coerce by field type: Int/Float to numeric literals, Boolean to true/false, Date (now, a timestamp, or a date string) to a () => dayjs(...) thunk, String/scalar to string literals, and enum only when the value is in values.",
    },
    surfaces: {
      type: "string-list",
      description:
        "Optional UI surfaces to update, comma-separated. Use template to auto-update simple generated Template forms; View/Unit stay planned as manual review.",
    },
    includeInLight: {
      type: "boolean",
      description: "Whether to add the field to the Light<Model> projection used by list/card displays.",
    },
    optional: {
      type: "boolean",
      description: "Whether a document may leave the field unset: writes .optional() on it.",
    },
  },
  optionalSurfaces: {
    dictionary: "include",
    template: "infer",
    unit: "infer",
    view: "infer",
    store: "infer",
  },
  steps: [
    inspectModuleStep("Read module files and detect existing field/UI patterns."),
    {
      id: "update-constant",
      title: "Update constant",
      tool: "updateConstantField",
      description: "Plan the source-of-truth field shape change.",
      run: async (plan, { addField, addEnumField }) => {
        const shared = {
          app: workflowStringInput(plan.inputs.app),
          module: workflowStringInput(plan.inputs.module),
          field: workflowStringInput(plan.inputs.field),
          defaultValue: workflowStringInput(plan.inputs.default),
          surfaces: workflowStringArrayInput(plan.inputs.surfaces),
          includeInLight: workflowBooleanInput(plan.inputs.includeInLight),
          optional: workflowBooleanInput(plan.inputs.optional),
        };
        const type = workflowStringInput(plan.inputs.type);
        const report =
          type?.toLowerCase() === "enum"
            ? await addEnumField({ ...shared, values: workflowStringListInput(plan.inputs.values) })
            : await addField({ ...shared, type });
        return primitiveReportToWorkflowStepResult(report);
      },
    },
    {
      id: "update-dictionary",
      title: "Update dictionary",
      tool: "updateDictionaryField",
      description: "Plan field labels and user-facing text.",
    },
    {
      id: "update-ui-surfaces",
      title: "Update UI surfaces",
      tool: "updateUiSurfaces",
      description: "Plan optional Template, Unit, View, and Store updates according to inferred surfaces.",
      when: "optionalSurfaces.* is include or infer",
      run: async (plan) => addFieldUiSurfaceInspection(plan),
    },
    syncGeneratedStep("Refresh generated files after source changes."),
    validateTarget,
  ],
  predictedChanges: [
    {
      target: "*/lib/<module>/<module>.constant.ts",
      action: "modify",
      applyScope: "auto",
      reason: "Field shape is added.",
    },
    {
      target: "*/lib/<module>/<module>.dictionary.ts",
      action: "modify",
      applyScope: "auto",
      reason: "Field label is added.",
    },
    {
      target: "*/lib/<module>/<Module>.Template.tsx",
      action: "modify",
      applyScope: "manual-review",
      reason: "Form surface may include the field.",
    },
    {
      target: "*/lib/cnst.ts",
      action: "sync",
      applyScope: "generated-sync",
      reason: "Generated constants may change after sync.",
    },
    {
      target: "*/lib/dict.ts",
      action: "sync",
      applyScope: "generated-sync",
      reason: "Generated dictionary barrel may change after sync.",
    },
  ],
  validation: baseValidation,
  completionCriteria: [
    "Field exists in source-of-truth module shape.",
    "Dictionary labels cover the field.",
    "Generated files are refreshed.",
    "Lint and typecheck pass.",
  ],
};
