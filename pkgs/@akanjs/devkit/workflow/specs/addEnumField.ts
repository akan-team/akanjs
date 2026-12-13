import {
  primitiveReportToWorkflowStepResult,
  workflowBooleanInput,
  workflowStringInput,
  workflowStringListInput,
} from "../stepRun";
import type { WorkflowSpec } from "../types";
import { baseValidation, inspectModuleStep, moduleInput, syncGeneratedStep, sysInputs, validateTarget } from "./shared";

export const addEnumFieldWorkflowSpec: WorkflowSpec = {
  schemaVersion: 1,
  name: "add-enum-field",
  description: "Plan an enum field addition with option and dictionary coverage.",
  whenToUse: "Use when the user asks to add a field with a closed set of values.",
  inputs: {
    ...sysInputs,
    ...moduleInput,
    field: { type: "string", required: true, description: "Name of the enum field to add." },
    values: { type: "string-list", required: true, description: "Comma-separated enum values." },
    default: { type: "string", description: "Optional default enum value." },
    optional: {
      type: "boolean",
      description: "Whether a document may leave the field unset: writes .optional() on it.",
    },
  },
  optionalSurfaces: {
    dictionary: "include",
    option: "include",
    template: "infer",
    unit: "infer",
    view: "infer",
    store: "infer",
  },
  steps: [
    inspectModuleStep("Read module files and existing enum conventions."),
    {
      id: "update-constant",
      title: "Update enum field",
      tool: "updateConstantEnumField",
      description: "Plan enum type and field shape changes.",
      run: async (plan, { addEnumField }) =>
        primitiveReportToWorkflowStepResult(
          await addEnumField({
            app: workflowStringInput(plan.inputs.app),
            module: workflowStringInput(plan.inputs.module),
            field: workflowStringInput(plan.inputs.field),
            values: workflowStringListInput(plan.inputs.values),
            defaultValue: workflowStringInput(plan.inputs.default),
            optional: workflowBooleanInput(plan.inputs.optional),
          }),
        ),
    },
    {
      id: "update-dictionary",
      title: "Update dictionary",
      tool: "updateDictionaryEnum",
      description: "Plan enum labels and field labels.",
    },
    {
      id: "update-option",
      title: "Update options",
      tool: "updateOptionEnum",
      description: "Plan option entries used by UI controls.",
    },
    syncGeneratedStep("Refresh generated files after enum source changes."),
    validateTarget,
  ],
  predictedChanges: [
    { target: "*/lib/<module>/<module>.constant.ts", action: "modify", reason: "Enum field shape is added." },
    { target: "*/lib/<module>/<module>.dictionary.ts", action: "modify", reason: "Enum labels are added." },
    { target: "*/lib/<module>/<module>.option.ts", action: "modify", reason: "Enum options may be added." },
  ],
  validation: baseValidation,
  completionCriteria: ["Enum values are represented.", "Labels and options exist.", "Sync, lint, and typecheck pass."],
};
