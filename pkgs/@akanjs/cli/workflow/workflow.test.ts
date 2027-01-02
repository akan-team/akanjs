import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import { ModuleExecutor } from "@akanjs/devkit/executors";
import { createTempLib, createTempModule, tempRoots, writeTempLib, writeText } from "@akanjs/devkit/test/testHelpers";
import {
  createPrimitiveWriteReport,
  type PrimitiveChangedFile,
  renderWorkflowApplyReport,
  type WorkflowApplyReport,
  workflowPathsForPlan,
  type WorkflowPlan,
  type WorkflowPlanInputs,
  workflowStatus,
  type WorkflowValidationCommandExecutor,
  type WorkflowValidationRunReport,
} from "@akanjs/devkit/workflow";
import { workflowSpecs } from "@akanjs/devkit/workflow/specs";
import { Logger } from "akanjs/common";
import { ModuleRunner } from "../module/module.runner";
import { WorkflowRunner } from "./workflow.runner";
import { WorkflowScript } from "./workflow.script";

const addFieldReport = (changedFiles: PrimitiveChangedFile[]) =>
  createPrimitiveWriteReport({
    command: "add-field",
    changedFiles,
    generatedFiles: [],
    validationCommands: [],
    diagnostics: [],
    nextActions: [],
  });

const planTaskWorkflow = async (
  inputs: WorkflowPlanInputs,
  { workflow = "add-field", plan = "task-priority", scaffold = true } = {},
) => {
  const { root, workspace, module } = track(await createTempModule("task"));
  if (scaffold) await new ModuleRunner().createModuleTemplate(module);
  const planPath = path.join(root, `.akan/workflows/plans/${plan}.json`);
  const runner = new WorkflowRunner();
  const output = await runner.plan(
    workflow,
    { app: "demo", module: "task", ...inputs },
    { format: "json", out: planPath, workspace },
  );
  return { root, workspace, module, planPath, runner, output };
};

afterEach(() => CommandContainer.clear());
const track = tempRoots();

describe("WorkflowRunner", () => {
  test("lists initial workflow specs", () => {
    const output = new WorkflowRunner().list({ format: "json" });
    const result = JSON.parse(output) as {
      workflows: { name: string }[];
    };

    expect(result.workflows.map((workflow) => workflow.name)).toEqual([
      "add-enum-field",
      "add-field",
      "add-mutation",
      "add-slice",
      "create-interaction",
      "create-module",
      "create-scalar",
      "create-ui",
      "rename-key",
    ]);
  });

  test("lists and explains the lint rules a workflow is the fix for", () => {
    const runner = new WorkflowRunner();
    const listed = JSON.parse(runner.list({ format: "json" })) as {
      workflows: { name: string; replacesRules: string[] }[];
    };
    const rulesOf = (name: string) => listed.workflows.find((workflow) => workflow.name === name)?.replacesRules;

    expect(rulesOf("add-mutation")).toEqual([
      "akan.store.multi-write",
      "akan.component.write-chain",
      "akan.store.root-write-chain",
      "akan.write.placement",
    ]);
    expect(rulesOf("create-interaction")).toEqual(["akan.component.store-access", "akan.write.placement"]);
    expect(rulesOf("add-field")).toEqual([]);
    expect(runner.list()).toContain("  - Fixes: `akan.component.store-access`");
    const explained = runner.explain("add-mutation");
    expect(explained).toContain(
      "## Replaces Rules\nThis path is the fix when lint or the gate reports:\n- `akan.store.multi-write`",
    );
    expect(explained).toContain("- `guard` (required):");
    expect(JSON.parse(runner.explain("add-mutation", { format: "json" })).replacesRules).toHaveLength(4);
    expect(runner.explain("add-field")).not.toContain("## Replaces Rules");
  });

  test("explains add-field with ordered steps and optional surfaces", () => {
    const output = new WorkflowRunner().explain("add-field");

    expect(output).toContain("# Workflow: add-field");
    expect(output).toContain("1. `inspect-module`");
    expect(output).toContain("2. `update-constant`");
    expect(output).toContain("- `template`: infer");
    expect(output).toContain("akan verify <app-or-lib>");
  });

  test("plans add-field as read-only json contract", async () => {
    const { output } = await planTaskWorkflow({ field: "priority", type: "enum", values: "low,medium,high" });
    const plan = JSON.parse(output) as WorkflowPlan;

    expect(plan).toMatchObject({
      schemaVersion: 1,
      workflow: "add-field",
      mode: "plan",
      requiresApproval: true,
      diagnostics: [],
    });
    expect(plan.inputs).toMatchObject({ app: "demo", module: "task", field: "priority", type: "enum" });
    expect(plan.optionalSurfaces.template).toBe("infer");
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({ code: "workflow-apply-first", kind: "auto-apply" }),
    );
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({ code: "workflow-validate-apply-report", kind: "validation" }),
    );
    expect(plan.recommendations.map((recommendation) => recommendation.code)).toContain("add-field-component");
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({
        code: "add-field-component",
        message: expect.stringContaining("Field.ToggleSelect"),
      }),
    );
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({ code: "add-field-ui-manual-review", kind: "manual-action" }),
    );
    expect(plan.predictedChanges).toContainEqual(
      expect.objectContaining({ target: "apps/demo/lib/task/task.constant.ts", applyScope: "auto" }),
    );
    expect(plan.validation).toContainEqual(
      expect.objectContaining({ command: "akan verify <app-or-lib>", kind: "verify" }),
    );
    expect(output).not.toContain("akan scan");
  });

  test("plans number field types as unsupported before apply", async () => {
    const { output } = await planTaskWorkflow({ field: "budget", type: "number" });
    const plan = JSON.parse(output) as WorkflowPlan;

    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({ code: "primitive-field-type-unsupported", input: "type" }),
    );
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({
        code: "add-field-type-choice",
        kind: "input-guidance",
        message: expect.stringContaining("Use Float for budget"),
      }),
    );
  });

  test("plans default literal normalization before apply", async () => {
    const { output } = await planTaskWorkflow({ field: "budget", type: "Float", default: "0" });
    const plan = JSON.parse(output) as WorkflowPlan;

    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({
        severity: "warning",
        code: "workflow-default-value-normalized",
        message: expect.stringContaining("Float literal 0"),
      }),
    );
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({
        code: "add-field-default-normalized",
        message: expect.stringContaining("Float literal 0"),
        action: expect.stringContaining("omit the default input"),
      }),
    );
  });

  test("plans invalid enum default before apply", async () => {
    const { output } = await planTaskWorkflow({
      field: "priority",
      type: "enum",
      values: "low,high",
      default: "medium",
    });
    const plan = JSON.parse(output) as WorkflowPlan;

    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({ severity: "error", code: "workflow-default-value-invalid", input: "default" }),
    );
  });

  test("writes workflow plan artifact when out is provided", async () => {
    const { planPath, output } = await planTaskWorkflow(
      { field: "priority", type: "enum", values: "low,medium,high" },
      { scaffold: false },
    );
    const saved = JSON.parse(await readFile(planPath, "utf8")) as WorkflowPlan;

    expect(saved.workflow).toBe("add-field");
    expect(saved.inputs.values).toEqual(["low", "medium", "high"]);
    expect(JSON.parse(output)).toMatchObject({ workflow: "add-field", mode: "plan" });
  });

  test("returns structured diagnostics for missing required input", async () => {
    const output = await new WorkflowRunner().plan("add-field", { app: "demo" });

    expect(output).toContain("[error] workflow-input-missing");
    expect(output).toContain('requires input "module"');
    expect(output).toContain('requires input "field"');
    expect(output).toContain('requires input "type"');
  });

  test("names the flag of a missing input and the passed inputs the workflow does not take", async () => {
    const output = await new WorkflowRunner().plan("create-scalar", { app: "demo", module: "videoDevice", field: "" });

    expect(output).toContain(
      'Workflow create-scalar requires input "scalar" (--scalar on the command line). It does not take "module", which was passed.',
    );
  });

  test("dry-runs workflow apply from a plan artifact without writing files", async () => {
    const { workspace, module, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });

    const output = await runner.apply(planPath, { dryRun: true, format: "json", workspace });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report).toMatchObject({ workflow: "add-field", mode: "dry-run", status: "passed" });
    expect(report.changedFiles.map((file) => file.path)).toContain("apps/demo/lib/task/task.constant.ts");
    expect(report.summary.sourceFilesChanged.map((file) => file.path)).toContain("apps/demo/lib/task/task.constant.ts");
    expect(report.summary.generatedFilesSynced.map((file) => file.path)).toContain("apps/demo/lib/cnst.ts");
    expect(report.commands.map((command) => command.command)).toContain("akan verify demo");
    expect(report.recommendedValidationCommands.map((command) => command.command)).toEqual(["akan verify demo"]);
    expect(report.appliedCommands).toEqual([]);
    expect(await module.readFile("task.constant.ts")).not.toContain("priority");
  });

  test("renders apply reports with user-facing outcome sections", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });

    const output = await runner.apply(planPath, { dryRun: true, workspace });

    expect(output).toContain("## Automatically Modified");
    expect(output).toContain("## Generated Sync");
    expect(output).toContain("Source files changed:");
    expect(output).toContain("Generated files queued for sync:");
    expect(output).toContain("## User Review Required");
    expect(output).toContain("## Validation Blockers");
  });

  test("applies add-field workflow through primitive step runners", async () => {
    const { workspace, module, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });

    const output = await runner.apply(planPath, {
      format: "json",
      workspace,
      operations: WorkflowRunner.operations(workspace),
    });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report).toMatchObject({ workflow: "add-field", mode: "apply", status: "passed" });
    expect(report.changedFiles.map((file) => file.path)).toContain("apps/demo/lib/task/task.constant.ts");
    expect(report.commands.map((command) => command.command)).toContain("akan verify demo");
    expect(report.recommendedValidationCommands.map((command) => command.command)).toEqual(["akan verify demo"]);
    expect(report.postApplyChecks).toContainEqual(
      expect.objectContaining({ code: "workflow-post-apply-constant-shape-valid", status: "passed" }),
    );
    expect(report.postApplyChecks).toContainEqual(
      expect.objectContaining({ code: "workflow-post-apply-dictionary-shape-valid", status: "passed" }),
    );
    expect(report.postApplyChecks).toContainEqual(
      expect.objectContaining({ code: "workflow-post-apply-field-order-valid", status: "passed" }),
    );
    expect(report.nextActions.length).toBeLessThanOrEqual(3);
    expect(report.nextActions.map((action) => action.action)).toContain("manual-review");
    expect(report.nextActions.map((action) => action.action)).toContain("validate");
    expect(report.appliedCommands).toEqual([]);
    expect(report.recommendations.map((recommendation) => recommendation.code)).toContain(
      "add-field-ui-surface-review",
    );
    expect(report.recommendations).toContainEqual(
      expect.objectContaining({ code: "workflow-apply-first", kind: "auto-apply" }),
    );
    expect(report.recommendations).toContainEqual(
      expect.objectContaining({ code: "workflow-validate-apply-report", kind: "validation" }),
    );
    expect(report.recommendations).toContainEqual(
      expect.objectContaining({ code: "add-field-ui-surface-review", kind: "manual-action" }),
    );
    expect(report.recommendations).toContainEqual(
      expect.objectContaining({
        code: "add-field-ui-surface-review",
        action: expect.stringContaining("users will not see"),
      }),
    );
    expect(await module.readFile("task.constant.ts")).toContain("priority: field(String),");
    expect(await module.readFile("task.dictionary.ts")).toContain(
      'priority: t(["Priority", "우선순위"]).desc(["Enter priority.", "우선순위 값을 입력합니다."])',
    );
  });

  test("plans and applies add-field into a library, writing an optional field", async () => {
    const { root, workspace, lib } = track(await createTempLib("shared"));
    await writeText(`${root}/libs/shared/akan.config.ts`, "export default {};\n");
    const module = ModuleExecutor.from(lib, "task");
    await new ModuleRunner().createModuleTemplate(module);
    const runner = new WorkflowRunner();
    const planPath = path.join(root, ".akan/workflows/plans/shared-memo.json");
    const plan = JSON.parse(
      await runner.plan(
        "add-field",
        { app: "shared", module: "task", field: "memo", type: "String", optional: "true" },
        { format: "json", out: planPath, workspace },
      ),
    ) as WorkflowPlan;

    expect(plan.diagnostics).toEqual([]);
    expect(plan.targetRoot).toBe("libs/shared");
    expect(plan.predictedChanges.map((change) => change.target)).toContain("libs/shared/lib/task/task.constant.ts");
    expect(plan.predictedChanges.filter((change) => !change.target.startsWith("libs/shared/"))).toEqual([]);
    expect(plan.recommendations).toContainEqual(
      expect.objectContaining({ message: "Insert memo: field(String).optional() in TaskInput." }),
    );

    const report = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
    ) as WorkflowApplyReport;
    expect(report).toMatchObject({ workflow: "add-field", mode: "apply", status: "passed" });
    expect(report.changedFiles.map((file) => file.path)).toContain("libs/shared/lib/task/task.constant.ts");
    expect(await module.readFile("task.constant.ts")).toContain("memo: field(String).optional(),");
  });

  test("fails workflow apply when dictionary field is outside the model object", async () => {
    const { workspace, module, planPath, runner } = await planTaskWorkflow(
      { field: "status", type: "String" },
      { plan: "task-status" },
    );
    const real = WorkflowRunner.operations(workspace);
    const addField: typeof real.addField = async (input) => {
      const written = await real.addField(input);
      await module.writeFile(
        "task.dictionary.ts",
        `import type { Task } from "./task.constant";
import { modelDictionary } from "akanjs/dictionary";

export const taskDictionary = modelDictionary("task")
  .model<Task>((t) => ({
    name: t(["Name", "이름"]),
  }))
  .slice("status", ["Status", "상태"])
  .translate({});
`,
      );
      return {
        ...written,
        changedFiles: [
          ...written.changedFiles,
          {
            path: "apps/demo/lib/task/task.dictionary.ts",
            action: "modify",
            reason: "Dictionary field was intentionally written outside .model().",
          },
        ],
      };
    };
    const operations = { ...real, addField };

    const output = await runner.apply(planPath, { format: "json", workspace, operations });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report.status).toBe("failed");
    expect(report.postApplyChecks).toContainEqual(
      expect.objectContaining({
        code: "workflow-post-apply-structure-invalid",
        target: "apps/demo/lib/task/task.dictionary.ts",
        status: "failed",
      }),
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "workflow-post-apply-structure-invalid",
        failureScope: "source-change",
        message: expect.stringContaining(".model<Task>"),
      }),
    );
    expect(report.nextActions.map((action) => action.action)).toContain("blocked");
    expect(report).toMatchObject({ generatedFiles: [], recommendedValidationCommands: [], commands: [] });
    expect(report.nextActions.map((action) => action.command)).not.toContain("akan verify demo");
  });

  test("queues no sync and names no validation for an apply that fails after its plan passed", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });
    const operations = WorkflowRunner.operations(workspace);
    const first = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations }),
    ) as WorkflowApplyReport;

    const output = await runner.apply(planPath, { workspace, operations });
    const report = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations }),
    ) as WorkflowApplyReport;

    expect(first).toMatchObject({ status: "passed", recommendedValidationCommands: [{ command: "akan verify demo" }] });
    expect(first.generatedFiles.length).toBeGreaterThan(0);

    expect(report).toMatchObject({
      status: "failed",
      changedFiles: [],
      generatedFiles: [],
      recommendedValidationCommands: [],
      commands: [],
    });
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ code: "primitive-field-exists" }));
    expect(report.nextActions.map((action) => action.command)).toEqual(["akan workflow explain add-field"]);
    expect(output).toContain("- Generated files queued for sync: 0");
    expect(output).not.toContain("akan verify demo");
  });

  test("fails workflow apply when numeric base import is missing after apply", async () => {
    const { workspace, module, planPath, runner } = await planTaskWorkflow(
      { field: "budget", type: "Int" },
      { plan: "task-budget" },
    );
    const addField = async () => {
      await module.writeFile(
        "task.constant.ts",
        `import { field, via } from "akanjs/constant";

export class TaskInput extends via((field) => ({
  budget: field(Int),
})) {}
`,
      );
      await module.writeFile(
        "task.dictionary.ts",
        `import type { Task } from "./task.constant";
import { modelDictionary } from "akanjs/dictionary";

export const taskDictionary = modelDictionary("task").model<Task>((t) => ({
  budget: t(["Budget", "예산"]),
}));
`,
      );
      return addFieldReport([
        {
          path: "apps/demo/lib/task/task.constant.ts",
          action: "modify",
          reason: "Constant field was intentionally written without a base import.",
        },
        {
          path: "apps/demo/lib/task/task.dictionary.ts",
          action: "modify",
          reason: "Dictionary field was written for structure validation.",
        },
      ]);
    };
    const operations = { ...WorkflowRunner.operations(workspace), addField };

    const output = await runner.apply(planPath, { format: "json", workspace, operations });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report.status).toBe("failed");
    expect(report.postApplyChecks).toContainEqual(
      expect.objectContaining({
        code: "workflow-post-apply-structure-invalid",
        target: "apps/demo/lib/task/task.constant.ts",
        status: "failed",
        message: expect.stringContaining('missing Int import from "akanjs/base"'),
      }),
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: "workflow-post-apply-structure-invalid", failureScope: "source-change" }),
    );
  });

  test("fails workflow apply when changedFiles path casing is inaccurate", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });

    const output = await runner.apply(planPath, {
      format: "json",
      workspace,
      operations: {
        ...WorkflowRunner.operations(workspace),
        addField: async () =>
          addFieldReport([
            {
              path: "apps/demo/lib/task/Task.constant.ts",
              action: "modify",
              reason: "Reported path intentionally uses wrong casing.",
            },
          ]),
      },
    });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report.status).toBe("failed");
    expect(report.postApplyChecks).toContainEqual(
      expect.objectContaining({ code: "workflow-path-casing-mismatch", status: "failed" }),
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: "workflow-path-casing-mismatch", failureScope: "source-change" }),
    );
  });

  test("applies Int default values as numeric literals through workflow apply", async () => {
    const { workspace, module, planPath, runner } = await planTaskWorkflow(
      { field: "budget", type: "Int", default: "0", surfaces: "template", includeInLight: "true" },
      { plan: "task-budget" },
    );

    const output = await runner.apply(planPath, {
      format: "json",
      workspace,
      operations: WorkflowRunner.operations(workspace),
    });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report.status).toBe("passed");
    expect(report.changedFiles.map((file) => file.path)).toContain("apps/demo/lib/task/Task.Template.tsx");
    expect(report.postApplyChecks?.map((check) => check.status)).toContain("passed");
    expect(await module.readFile("task.constant.ts")).toContain("budget: field(Int, { default: 0 }),");
    expect(await module.readFile("task.constant.ts")).toContain('"budget"');
    expect(await module.readFile("Task.Template.tsx")).toContain("<Field.Number");
  });

  test("persists apply reports as validation targets when workspace is provided", async () => {
    const { root, workspace, planPath, runner } = await planTaskWorkflow(
      { field: "rating", type: "Float" },
      { plan: "task-rating" },
    );

    const output = await runner.apply(planPath, { dryRun: true, format: "json", workspace });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report.runId?.startsWith("dry-run-")).toBe(true);
    expect(report.validationTarget).toBe(report.applyReportPath);
    expect(report.applyReportPath).toBe(`.akan/workflows/runs/${report.runId}.json`);
    expect(await Bun.file(path.join(root, report.applyReportPath ?? "")).exists()).toBe(true);
    expect(report.recommendations.map((recommendation) => recommendation.code)).toContain("add-field-import");
    expect(report.recommendations).toContainEqual(
      expect.objectContaining({ code: "add-field-component", message: expect.stringContaining("Field.Number") }),
    );
  });

  test("fails add-field workflow apply for ambiguous number type", async () => {
    const { workspace, module, planPath, runner } = await planTaskWorkflow(
      { field: "budget", type: "number" },
      { plan: "task-budget" },
    );

    const output = await runner.apply(planPath, {
      format: "json",
      workspace,
      operations: WorkflowRunner.operations(workspace),
    });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report).toMatchObject({ workflow: "add-field", mode: "apply", status: "failed" });
    expect(report.recommendations).toContainEqual(
      expect.objectContaining({
        code: "add-field-type-choice",
        message: expect.stringContaining("Use Float for budget"),
      }),
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: "primitive-field-type-unsupported", input: "type" }),
    );
    expect(await module.readFile("task.constant.ts")).not.toContain("field(Number)");
    expect(await module.readFile("task.constant.ts")).not.toContain("budget:");
  });

  test("fails a dry run of a plan with an error, listing no edits and no apply or validate hint", async () => {
    const { workspace, planPath, runner, output } = await planTaskWorkflow({ field: "budget", type: "Number" });
    const applyHintsOf = (recommendations: WorkflowPlan["recommendations"]) =>
      recommendations.map(({ kind }) => kind).filter((kind) => kind === "auto-apply" || kind === "validation");

    const dryRun = JSON.parse(
      await runner.apply(planPath, { dryRun: true, format: "json", workspace }),
    ) as WorkflowApplyReport;

    expect(applyHintsOf((JSON.parse(output) as WorkflowPlan).recommendations)).toEqual([]);
    expect(dryRun).toMatchObject({
      mode: "dry-run",
      status: "failed",
      changedFiles: [],
      generatedFiles: [],
      recommendedValidationCommands: [],
    });
    expect(dryRun.diagnostics.map(({ code }) => code)).toEqual(["primitive-field-type-unsupported"]);
    expect(dryRun.nextActions.map(({ command }) => command)).toEqual(["akan workflow explain add-field"]);
    expect(applyHintsOf(dryRun.recommendations)).toEqual([]);
    const rendered = await runner.apply(planPath, { dryRun: true, workspace });
    expect(rendered).toContain("- Status: failed\n");
    expect(rendered).toContain("- Source files changed: 0\n");
    expect(rendered).toContain("## Automatically Modified\n- none\n");
  });

  test("fails an apply given no primitive operations to run its steps", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow(
      { mutation: "archiveTask", guard: "Public" },
      { workflow: "add-mutation", plan: "archive-task" },
    );

    const output = await runner.apply(planPath, { format: "json", workspace });
    const report = JSON.parse(output) as WorkflowApplyReport;

    expect(report.status).toBe("failed");
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain("workflow-operations-missing");
    expect(report.changedFiles).toEqual([]);
  });

  test("runs every add-mutation and add-slice step, leaving the UI surfaces as a review", async () => {
    const { root, workspace, module } = track(await createTempModule("task"));
    await new ModuleRunner().createModuleTemplate(module);
    const runner = new WorkflowRunner();
    const operations = WorkflowRunner.operations(workspace);
    const inputs = {
      app: "demo",
      module: "task",
      field: null,
      type: null,
      values: null,
      default: null,
      scalar: null,
      surface: null,
      mutation: null,
      slice: null,
    };
    const applyWorkflow = async (workflow: string, extra: Record<string, string>) => {
      const planPath = path.join(root, `.akan/workflows/plans/${workflow}.json`);
      await runner.plan(workflow, { ...inputs, ...extra }, { format: "json", out: planPath, workspace });
      return JSON.parse(await runner.apply(planPath, { format: "json", workspace, operations })) as WorkflowApplyReport;
    };

    const mutationReport = await applyWorkflow("add-mutation", { mutation: "archiveTask", guard: "Public" });
    const sliceReport = await applyWorkflow("add-slice", { slice: "inOwner" });

    for (const report of [mutationReport, sliceReport]) {
      expect(report.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
      expect(report.status).toBe("passed");
    }
    expect(mutationReport.recommendations).toContainEqual(
      expect.objectContaining({ code: "add-mutation-action-surface-review", kind: "manual-action" }),
    );
    expect(sliceReport.recommendations).toContainEqual(
      expect.objectContaining({
        code: "add-slice-view-surface-review",
        action: expect.stringContaining("fetch.initTaskInOwner()"),
      }),
    );
    const signalSource = await module.readFile("task.signal.ts");
    expect(signalSource).toContain("archiveTask: mutation(cnst.Task, { guards: [Public], rateLimit: { calls: 20 } })");
    expect(signalSource).toContain("inOwner: init({ guards: [None] })");
    expect(signalSource).toMatch(/import \{[^}]*\bNone\b[^}]*\} from "akanjs\/signal";/);
  });

  test("validates a workflow plan and stores a run report", async () => {
    const { root, workspace, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });

    const output = await runner.validate(planPath, {
      format: "json",
      workspace,
      execute: async (command) => ({
        command: command.command,
        reason: command.reason,
        kind: command.kind,
        status: "passed",
        exitCode: 0,
        stdout: "ok",
      }),
    });
    const report = JSON.parse(output) as WorkflowValidationRunReport;
    const saved = JSON.parse(await readFile(path.join(root, ".akan/workflows/runs", `${report.runId}.json`), "utf8"));

    expect(report).toMatchObject({
      workflow: "add-field",
      mode: "validate",
      status: "passed",
      sourceStatus: "passed",
      workspaceStatus: "passed",
      summary: {
        sourceChange: "passed",
        generatedSync: "passed",
        workspaceConfig: "passed",
        environment: "passed",
      },
      overallStatus: "passed",
    });
    expect(report.commands).toContainEqual(expect.objectContaining({ command: "akan verify demo", kind: "verify" }));
    expect(report.knownBlockers).toEqual([]);
    expect(saved.runId).toBe(report.runId);
  });

  test("reads a failed sync out of the akan verify header", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow(
      { field: "priority", type: "String" },
      { scaffold: false },
    );
    const validateWith = async (stdout: string) =>
      JSON.parse(
        await runner.validate(planPath, {
          format: "json",
          workspace,
          execute: async (command) => ({
            command: command.command,
            reason: command.reason,
            kind: command.kind,
            status: "failed",
            exitCode: 1,
            stdout,
          }),
        }),
      ) as WorkflowValidationRunReport;

    const syncFailed = await validateWith("verify fail · demo · sync 1 error · typecheck skipped · 0.4s\nx");
    const lintFailed = await validateWith("verify fail · demo · lint 2 errors · typecheck ok · 3.1s\nx");

    expect(syncFailed.summary.generatedSync).toBe("failed");
    expect(lintFailed.summary.generatedSync).toBe("passed");
  });

  test("adds failure scope hints to validation command failures", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow(
      { field: "priority", type: "String" },
      { scaffold: false },
    );
    const lintFails: WorkflowValidationCommandExecutor = async (command) => ({
      command: command.command,
      reason: command.reason,
      kind: command.kind,
      status: command.kind === "verify" ? "failed" : "passed",
      exitCode: command.kind === "verify" ? 1 : 0,
      failureScope: command.kind === "verify" ? "workspace-config" : undefined,
      stderr: command.kind === "verify" ? "oxlint.config.ts: invalid configuration" : undefined,
    });

    const output = await runner.validate(planPath, { format: "json", workspace, execute: lintFails });
    const report = JSON.parse(output) as WorkflowValidationRunReport;

    expect(report).toMatchObject({
      status: "failed",
      sourceStatus: "passed",
      workspaceStatus: "failed",
      validationCommandsStatus: "failed",
      baselineStatus: "unknown",
      summary: {
        sourceChange: "passed",
        generatedSync: "passed",
        validationCommands: "failed",
        baseline: "unknown",
        workspaceConfig: "failed",
        environment: "passed",
      },
      overallStatus: "blocked-by-workspace-config",
    });
    expect(report.knownBlockers).toContainEqual(
      expect.objectContaining({ command: "akan verify demo", failureScope: "workspace-config" }),
    );
    expect(report.commands).toContainEqual(
      expect.objectContaining({ command: "akan verify demo", kind: "verify", failureScope: "workspace-config" }),
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "workflow-validation-command-failed",
        command: "akan verify demo",
        kind: "verify",
        failureScope: "workspace-config",
      }),
    );

    const secondOutput = await runner.validate(planPath, { format: "json", workspace, execute: lintFails });
    const secondReport = JSON.parse(secondOutput) as WorkflowValidationRunReport;

    expect(secondReport.knownBlockers).toContainEqual(
      expect.objectContaining({
        command: "akan verify demo",
        failureScope: "workspace-config",
        known: true,
        message: expect.stringContaining("Known baseline blocker"),
      }),
    );
  });

  test("separates passing source validation from baseline workspace blockers", async () => {
    const { root, workspace, planPath, runner } = await planTaskWorkflow({ field: "priority", type: "String" });
    await writeText(`${root}/apps/demo/base.ts`, "export const unrelated = true;\n");
    const passes: WorkflowValidationCommandExecutor = async (command) => ({
      command: command.command,
      reason: command.reason,
      kind: command.kind,
      status: "passed",
      exitCode: 0,
    });

    const output = await runner.validate(planPath, { format: "json", workspace, execute: passes });
    const report = JSON.parse(output) as WorkflowValidationRunReport;

    expect(report).toMatchObject({
      status: "failed",
      sourceStatus: "passed",
      validationCommandsStatus: "passed",
      baselineStatus: "failed",
      overallStatus: "passed-with-baseline-blockers",
      summary: {
        sourceChange: "passed",
        validationCommands: "passed",
        baseline: "failed",
      },
    });
    expect(report.baselineSummary).toMatchObject({
      status: "failed",
      totalErrors: expect.any(Number),
      detailsIncluded: false,
    });
    expect(report.baselineDiagnostics).toEqual([]);

    const detailedOutput = await runner.validate(planPath, {
      format: "json",
      workspace,
      includeBaselineDetails: true,
      execute: passes,
    });
    const detailedReport = JSON.parse(detailedOutput) as WorkflowValidationRunReport;

    expect(detailedReport.baselineSummary.detailsIncluded).toBe(true);
    expect(detailedReport.baselineDiagnostics).toContainEqual(
      expect.objectContaining({ code: "app-root-unknown-entry" }),
    );
  });

  test("runs the validation its spec names for a workspace target, not what a plan file carries", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow(
      { field: "priority", type: "String" },
      { scaffold: false },
    );
    const ran: string[] = [];
    const records: WorkflowValidationCommandExecutor = async (command) => {
      ran.push(command.command);
      return { command: command.command, reason: command.reason, status: "passed", exitCode: 0 };
    };
    const rewritePlan = async (edit: (plan: WorkflowPlan) => WorkflowPlan) =>
      await writeFile(planPath, JSON.stringify(edit(JSON.parse(await readFile(planPath, "utf8")) as WorkflowPlan)));

    await rewritePlan((plan) => ({
      ...plan,
      validation: [
        { command: "akan verify <app-or-lib>; touch marker", reason: "edited", kind: "verify" },
        { command: "akan deploy demo", reason: "edited", kind: "custom" },
      ],
    }));
    await runner.validate(planPath, { format: "json", workspace, execute: records });
    expect(ran).toEqual(["akan verify demo"]);

    ran.length = 0;
    await rewritePlan((plan) => ({ ...plan, inputs: { ...plan.inputs, app: "demo;id" } }));
    const report = JSON.parse(
      await runner.validate(planPath, { format: "json", workspace, execute: records }),
    ) as WorkflowValidationRunReport;
    expect(ran).toEqual([]);
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ code: "workflow-target-missing" }));
  });

  test("refuses to plan or apply name inputs that carry a path or shell text", async () => {
    const { workspace, planPath, runner, output } = await planTaskWorkflow(
      { field: "priority level", type: "String" },
      { scaffold: false },
    );
    expect((JSON.parse(output) as WorkflowPlan).diagnostics).toContainEqual(
      expect.objectContaining({ code: "workflow-input-invalid", input: "field" }),
    );

    const plan = JSON.parse(await readFile(planPath, "utf8")) as WorkflowPlan;
    await writeFile(
      planPath,
      JSON.stringify({ ...plan, diagnostics: [], inputs: { ...plan.inputs, field: "priority", module: "../../x" } }),
    );
    const report = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
    ) as WorkflowApplyReport;

    expect(report.status).toBe("failed");
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["workflow-plan-inputs-invalid"]);
    expect(report.changedFiles).toEqual([]);
  });

  test("reads stored workflow run reports", async () => {
    const { workspace, planPath, runner } = await planTaskWorkflow(
      { field: "priority", type: "String" },
      { scaffold: false },
    );
    const validateOutput = await runner.validate(planPath, {
      format: "json",
      workspace,
      execute: async (command) => ({ command: command.command, reason: command.reason, status: "passed", exitCode: 0 }),
    });
    const run = JSON.parse(validateOutput) as WorkflowValidationRunReport;

    const output = await runner.report(run.runId, { format: "json", workspace });

    expect(JSON.parse(output)).toMatchObject({ runId: run.runId, workflow: "add-field", mode: "validate" });
  });

  const moduleWorkflows: [string, WorkflowPlanInputs][] = [
    ["add-enum-field", { field: "kind", values: "fire,water" }],
    ["add-field", { field: "nickname", type: "String" }],
    ["add-mutation", { mutation: "evolvePokemon", guard: "Public" }],
    ["add-slice", { slice: "inParty" }],
    ["create-ui", { surface: "view" }],
    ["rename-key", { slice: "inPublic", to: "inParty" }],
  ];

  describe("a module the target lacks", () => {
    test("is refused at plan time by every workflow that writes into an existing module", async () => {
      const { workspace, module } = track(await createTempModule("task"));
      await new ModuleRunner().createModuleTemplate(module);
      const runner = new WorkflowRunner();
      const planOf = async (workflow: string, inputs: WorkflowPlanInputs) =>
        JSON.parse(
          await runner.plan(workflow, { app: "demo", ...inputs }, { format: "json", workspace }),
        ) as WorkflowPlan;

      for (const [workflow, inputs] of moduleWorkflows) {
        const plan = await planOf(workflow, { module: "pokemon", ...inputs });
        expect(plan.diagnostics).toEqual([
          {
            severity: "error",
            code: "workflow-module-missing",
            input: "module",
            message:
              "No module named pokemon in apps/demo: apps/demo/lib/pokemon does not exist. Its database modules are task. If pokemon is a new model, create it with the create-module workflow first, then plan this again.",
          },
        ]);
        expect([plan.predictedChanges, plan.recommendations]).toEqual([[], []]);
      }
      expect((await planOf("add-field", { module: "Task", field: "nickname", type: "String" })).diagnostics).toEqual([
        expect.objectContaining({
          code: "workflow-module-missing",
          message: expect.stringContaining("Did you mean task?"),
        }),
      ]);
      expect((await planOf("create-module", { module: "pokemon" })).diagnostics).toEqual([]);
      expect(
        (await planOf("add-field", { app: "pokedex", module: "task", field: "nickname", type: "String" })).diagnostics,
      ).toEqual([
        expect.objectContaining({ code: "workflow-target-missing", message: expect.stringContaining("Apps: demo.") }),
      ]);
      expect(
        workflowSpecs
          .filter((spec) => spec.inputs.module?.mustExist)
          .map((spec) => spec.name)
          .sort(),
      ).toEqual(moduleWorkflows.map(([workflow]) => workflow));
    });

    test("names the scalar, the service or the library a module name points at, instead of create-module", async () => {
      const { root, workspace, module } = track(await createTempModule("task"));
      await new ModuleRunner().createModuleTemplate(module);
      await writeText(`${root}/apps/demo/lib/__scalar/address/address.constant.ts`, "");
      await writeText(`${root}/apps/demo/lib/_demo/demo.service.ts`, "");
      await writeText(`${root}/libs/shared/akan.config.ts`, "export default {};\n");
      await writeText(`${root}/libs/shared/lib/user/user.constant.ts`, "");
      const runner = new WorkflowRunner();
      const messageOf = async (moduleName: string) => {
        const plan = JSON.parse(
          await runner.plan(
            "add-field",
            { app: "demo", module: moduleName, field: "nickname", type: "String" },
            { format: "json", workspace },
          ),
        ) as WorkflowPlan;
        return plan.diagnostics.map((diagnostic) => diagnostic.message).join(" ");
      };

      expect(await messageOf("address")).toContain(
        "apps/demo/lib/__scalar/address is a scalar, and this workflow writes only into a module under apps/demo/lib.",
      );
      expect(await messageOf("demo")).toContain(
        "Its database modules are task. apps/demo/lib/_demo is a service module, which stores no model, and this workflow writes only into a database module.",
      );
      expect(await messageOf("user")).toContain("user is in libs/shared, so plan this with --app shared.");
      for (const moduleName of ["address", "demo", "user"])
        expect(await messageOf(moduleName)).not.toContain("create-module");
    });

    test("sends a field for a model of a library in use to create-module, whose plan extends that model", async () => {
      const { root, workspace, app } = track(await createTempModule("task"));
      await app.writeFile("common/uses.ts", 'export * from "@libs/market";\n');
      await writeTempLib(root, "market", {
        "lib/seller/seller.constant.ts": "export {};\n",
        "lib/pushLog/pushLog.constant.ts": "export {};\n",
      });
      const runner = new WorkflowRunner();
      const planOf = async (workflow: string, inputs: Record<string, string>) =>
        JSON.parse(
          await runner.plan(workflow, { app: "demo", ...inputs }, { format: "json", workspace }),
        ) as WorkflowPlan;

      const field = await planOf("add-field", { module: "seller", field: "grade", type: "String" });
      expect(field.diagnostics[0]?.message).toEndWith(
        "seller is a model of libs/market, which demo uses: extend it in apps/demo with the create-module workflow first, then plan this again. To change the library itself, plan this with --app market.",
      );

      const { diagnostics, optionalSurfaces, predictedChanges } = await planOf("create-module", { module: "seller" });
      expect(diagnostics).toEqual([]);
      expect(optionalSurfaces).toEqual({ page: "skip", template: "skip", unit: "skip", view: "skip" });
      expect(predictedChanges[0]).toMatchObject({
        action: "create",
        reason: expect.stringContaining("They extend the model seller of libs/market and hold no UI files."),
      });

      expect((await planOf("create-module", { module: "pushlog" })).diagnostics).toEqual([
        expect.objectContaining({
          code: "workflow-input-invalid",
          message: expect.stringContaining("Use pushLog to extend it"),
        }),
      ]);
    });

    test("fails a dry run and an apply of a plan that names it, writing nothing", async () => {
      const { workspace, module, planPath, runner } = await planTaskWorkflow({ field: "nickname", type: "String" });
      const plan = JSON.parse(await readFile(planPath, "utf8")) as WorkflowPlan;
      await writeFile(planPath, JSON.stringify({ ...plan, inputs: { ...plan.inputs, module: "pokemon" } }));

      const dryRun = JSON.parse(
        await runner.apply(planPath, { dryRun: true, format: "json", workspace }),
      ) as WorkflowApplyReport;
      const applied = JSON.parse(
        await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
      ) as WorkflowApplyReport;

      expect(dryRun).toMatchObject({ mode: "dry-run", status: "failed", changedFiles: [] });
      expect(applied).toMatchObject({ mode: "apply", status: "failed", changedFiles: [] });
      for (const report of [dryRun, applied])
        expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["workflow-module-missing"]);
      expect(await module.readFile("task.constant.ts")).not.toContain("nickname");
    });
  });

  test("a field its module's source has no place for is refused at plan time, with the reason", async () => {
    const { workspace, module } = track(await createTempModule("task"));
    await new ModuleRunner().createModuleTemplate(module);
    const planOf = async (workflow: string, inputs: WorkflowPlanInputs) =>
      JSON.parse(
        await new WorkflowRunner().plan(
          workflow,
          { app: "demo", module: "task", ...inputs },
          { format: "json", workspace },
        ),
      ) as WorkflowPlan;
    const refusedWith = (input: string, message: string) => [
      expect.objectContaining({ severity: "error", input, message: expect.stringContaining(message) }),
    ];

    expect((await planOf("add-field", { field: "due-date", type: "Date" })).diagnostics).toEqual(
      refusedWith("field", "Use dueDate"),
    );
    expect((await planOf("add-slice", { slice: "in-party" })).diagnostics).toEqual(refusedWith("slice", "Use inParty"));
    expect((await planOf("add-field", { field: "name", type: "String" })).diagnostics).toEqual(
      refusedWith("field", 'Field "name" already exists'),
    );
    const enumPlan = { field: "state", values: "in-progress,2d", default: "done" };
    expect((await planOf("add-enum-field", enumPlan)).diagnostics).toEqual(
      refusedWith("default", "must be one of: in-progress, 2d"),
    );

    const constant = await module.readFile("task.constant.ts");
    await module.writeFile(
      "task.constant.ts",
      constant.replace(/via\(\(field\) => \(\{[\s\S]*?\}\)\)/, "via(taskFields)"),
    );
    const plan = await planOf("add-field", { field: "due", type: "Date" });
    expect(plan.diagnostics).toEqual([
      expect.objectContaining({
        code: "primitive-constant-shape-unsupported",
        message: expect.stringContaining("Give its via() a `(field) => ({ … })` argument"),
      }),
    ]);
    expect([plan.predictedChanges, plan.recommendations]).toEqual([[], []]);
    expect(await module.readFile("task.dictionary.ts")).not.toContain("due:");
  });

  test("a field no stored model can have is refused at plan time", async () => {
    const { workspace, module } = track(await createTempModule("task"));
    await new ModuleRunner().createModuleTemplate(module);
    const inputs = { app: "demo", module: "task", field: "save", type: "Int" };
    const plan = JSON.parse(
      await new WorkflowRunner().plan("add-field", inputs, { format: "json", workspace }),
    ) as WorkflowPlan;
    expect(plan.diagnostics).toEqual([
      expect.objectContaining({
        code: "workflow-input-invalid",
        input: "field",
        message: expect.stringContaining('takes another name: "save" is a method every document has'),
      }),
    ]);
  });

  test("a new module's or scalar's name that could not be synced is refused at plan time and by an apply", async () => {
    const { root, workspace, module } = track(await createTempModule("task"));
    await new ModuleRunner().createModuleTemplate(module);
    await writeText(`${root}/apps/demo/lib/_demo/demo.service.ts`, "");
    const runner = new WorkflowRunner();
    const planOf = async (workflow: string, inputs: WorkflowPlanInputs, out?: string) =>
      JSON.parse(
        await runner.plan(workflow, { app: "demo", ...inputs }, { format: "json", workspace, out }),
      ) as WorkflowPlan;

    for (const [name, reason] of [
      ["user-profile", "Use userProfile"],
      ["UserProfile", "Use userProfile"],
      ["class", "reserved word"],
      ["base", "the generated files already use"],
      ["demo", "is the name of apps/demo/lib/_demo, the service module every app starts with. Delete that folder"],
    ] as const)
      for (const [workflow, input] of [
        ["create-module", "module"],
        ["create-scalar", "scalar"],
      ] as const) {
        const plan = await planOf(workflow, { [input]: name });
        expect(plan.diagnostics).toEqual([
          { severity: "error", code: "workflow-input-invalid", input, message: expect.stringContaining(reason) },
        ]);
        expect(plan.predictedChanges).toEqual([]);
      }

    expect((await planOf("create-scalar", { scalar: "task" })).diagnostics).toEqual([
      expect.objectContaining({ message: expect.stringContaining("is the name of apps/demo/lib/task") }),
    ]);

    const planPath = path.join(root, "plan.json");
    const plan = await planOf("create-module", { module: "userProfile" }, planPath);
    expect(plan.diagnostics).toEqual([]);
    await writeFile(planPath, JSON.stringify({ ...plan, inputs: { ...plan.inputs, module: "user-profile" } }));
    const applied = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
    ) as WorkflowApplyReport;
    expect(applied).toMatchObject({ status: "failed", changedFiles: [] });
    expect(await Bun.file(`${root}/apps/demo/lib/user-profile/user-profile.constant.ts`).exists()).toBe(false);

    await writeFile(planPath, JSON.stringify(plan));
    const created = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
    ) as WorkflowApplyReport;
    const note =
      "Anybody can read userProfile until its guards change: `get` and `inPublic` in lib/userProfile/userProfile.signal.ts.";
    expect(created).toMatchObject({ status: "passed", notes: [note] });
    expect(renderWorkflowApplyReport(created).trimEnd().split("\n").at(-1)).toBe(note);
  });

  test("imports a scalar field type it writes, and refuses at plan time a type it cannot find", async () => {
    const { root, workspace, module, planPath, runner } = await planTaskWorkflow({
      field: "location",
      type: "Address",
    });
    const refused = JSON.parse(
      await runner.plan(
        "add-field",
        { app: "demo", module: "task", field: "location", type: "Address" },
        { format: "json", workspace },
      ),
    ) as WorkflowPlan;
    await writeText(path.join(root, "apps/demo/lib/__scalar/address/address.constant.ts"), "export class Address {}\n");
    await runner.plan(
      "add-field",
      { app: "demo", module: "task", field: "location", type: "Address" },
      { format: "json", out: planPath, workspace },
    );

    const report = JSON.parse(
      await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
    ) as WorkflowApplyReport;

    expect(refused.diagnostics).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "primitive-field-type-unknown",
        input: "type",
        message: expect.stringContaining(
          'Field type "Address" names Address, which is not a built-in or akanjs/base type, not imported by apps/demo/lib/task/task.constant.ts, and not a scalar or model in apps/demo. It has no scalars. Its models are Task.',
        ),
      }),
    ]);
    expect(report.status).toBe("passed");
    const constant = await module.readFile("task.constant.ts");
    expect(constant).toContain('import { Address } from "../__scalar/address/address.constant";');
    expect(constant).toContain("location: field(Address),");
  });

  describe("create-ui", () => {
    const zoneTemplate = `"use client";
import type { ReactNode } from "react";

interface MainProps {
  className?: string;
  children?: ReactNode;
}
export const Main = ({ className, children }: MainProps) => {
  return <section className={className}>{children}</section>;
};
`;
    const utilTemplate = `"use client";
import type { ReactNode } from "react";

interface ActionProps {
  className?: string;
  children?: ReactNode;
}
export const Action = ({ className, children }: ActionProps) => {
  return (
    <button type="button" className={className}>
      {children}
    </button>
  );
};
`;
    const setup = async () => {
      const { root, workspace, module, app } = track(await createTempModule("task"));
      await new ModuleRunner().createModuleTemplate(module);
      await new ModuleRunner().createService(ModuleExecutor.from(app, "_camera"));
      const runner = new WorkflowRunner();
      const planOf = async (inputs: WorkflowPlanInputs, out?: string) =>
        JSON.parse(
          await runner.plan("create-ui", { app: "demo", ...inputs }, { format: "json", out, workspace }),
        ) as WorkflowPlan;
      const applyPlan = async (inputs: WorkflowPlanInputs) => {
        const planPath = path.join(root, ".akan/workflows/plans/create-ui.json");
        await planOf(inputs, planPath);
        return JSON.parse(
          await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
        ) as WorkflowApplyReport;
      };
      return { root, workspace, module, planOf, applyPlan };
    };

    test("writes a Zone and a Util for a database module", async () => {
      const { root, module, planOf, applyPlan } = await setup();
      for (const file of ["Task.Zone.tsx", "Task.Util.tsx"]) await rm(path.join(root, "apps/demo/lib/task", file));

      expect((await planOf({ module: "task", surface: "zone" })).predictedChanges[0]?.target).toBe(
        "apps/demo/lib/task/Task.Zone.tsx",
      );
      expect((await applyPlan({ module: "task", surface: "zone" })).status).toBe("passed");
      expect((await applyPlan({ module: "task", surface: "util" })).status).toBe("passed");

      expect(await module.readFile("Task.Zone.tsx")).toContain("export const Card");
      expect(await module.readFile("Task.Util.tsx")).toContain("export const");
    });

    test("writes a Zone and a Util for a service module addressed with or without its underscore", async () => {
      const { root, planOf, applyPlan } = await setup();

      for (const [name, surface, content, file] of [
        ["camera", "zone", zoneTemplate, "Camera.Zone.tsx"],
        ["_camera", "util", utilTemplate, "Camera.Util.tsx"],
      ] as const) {
        const plan = await planOf({ module: name, surface });
        expect(plan.diagnostics).toEqual([]);
        expect(plan.predictedChanges[0]?.target).toBe(`apps/demo/lib/_camera/${file}`);
        const report = await applyPlan({ module: name, surface });
        expect(report.status).toBe("passed");
        expect(await readFile(path.join(root, "apps/demo/lib/_camera", file), "utf8")).toBe(content);
      }
    });

    test("refuses a View, Unit or Template for a service module", async () => {
      const { planOf } = await setup();

      for (const module of ["camera", "_camera"])
        for (const surface of ["view", "unit", "template"]) {
          const plan = await planOf({ module, surface });
          expect(plan.diagnostics).toEqual([
            {
              severity: "error",
              code: "workflow-module-not-database",
              input: "module",
              message: `apps/demo/lib/_camera is a service module, which stores no model, so create-ui takes only zone or util there; a ${surface} needs a database module.`,
            },
          ]);
        }
    });

    test("refuses to overwrite a component that exists, at plan time and at apply time, writing nothing", async () => {
      const { root, module, planOf, applyPlan } = await setup();
      const cases = [
        ["task", "zone", "task/Task.Zone.tsx"],
        ["task", "view", "task/Task.View.tsx"],
        ["task", "unit", "task/Task.Unit.tsx"],
        ["task", "template", "task/Task.Template.tsx"],
        ["camera", "zone", "_camera/Camera.Zone.tsx"],
      ] as const;
      await writeText(path.join(root, "apps/demo/lib/_camera/Camera.Zone.tsx"), "// mine\n");
      await module.writeFile("Task.Zone.tsx", "// mine\n");

      for (const [name, surface, file] of cases) {
        const target = path.join(root, "apps/demo/lib", file);
        if (surface !== "zone") await writeText(target, "// mine\n");
        const plan = await planOf({ module: name, surface });
        expect(plan.diagnostics).toEqual([
          expect.objectContaining({
            severity: "error",
            code: "workflow-ui-file-exists",
            message: expect.stringContaining(`apps/demo/lib/${file} already exists`),
          }),
        ]);
        const report = await applyPlan({ module: name, surface });
        expect(report.status).toBe("failed");
        expect(report.changedFiles).toEqual([]);
        expect(await readFile(target, "utf8")).toBe("// mine\n");
      }
    });
  });

  describe("a service module", () => {
    const planTaskAndService = async () => {
      const planned = await planTaskWorkflow({ field: "nickname", type: "String" });
      await new ModuleRunner().createService(ModuleExecutor.from(planned.module.sys, "_localBuild"));
      return planned;
    };

    test("is refused at plan time by every workflow that writes into a module, naming the database modules", async () => {
      const { workspace, runner } = await planTaskAndService();
      const planOf = async (workflow: string, inputs: WorkflowPlanInputs) =>
        JSON.parse(
          await runner.plan(workflow, { app: "demo", module: "_localBuild", ...inputs }, { format: "json", workspace }),
        ) as WorkflowPlan;
      const serviceModule =
        "_localBuild in apps/demo is a service module, which stores no model. <workflow> needs a database module, one with lib/<model>/<model>.constant.ts. Its database modules are task.";

      for (const [workflow, inputs] of moduleWorkflows) {
        const plan = await planOf(workflow, inputs);
        expect(plan.diagnostics).toEqual([
          expect.objectContaining({ severity: "error", code: "workflow-module-not-database", input: "module" }),
        ]);
        if (workflow !== "create-ui")
          expect(plan.diagnostics[0]?.message).toStartWith(serviceModule.replace("<workflow>", workflow));
        expect([plan.predictedChanges, plan.recommendations]).toEqual([[], []]);
      }
      expect((await planOf("add-field", { field: "nickname", type: "String" })).diagnostics[0]?.message).toEndWith(
        "Its database modules are task. Add the field to one of them, or create its model with the create-module workflow first; a value several models embed is a scalar, made with create-scalar and added to a model as a field of that type.",
      );
      expect((await planOf("add-slice", { slice: "inParty" })).diagnostics[0]?.message).toEndWith(
        "Its database modules are task. Plan this on one of them, or create the model with the create-module workflow first.",
      );
      expect((await planOf("add-field", { module: "task", field: "nickname", type: "String" })).diagnostics).toEqual(
        [],
      );
    });

    test("fails a dry run and an apply of a plan that names it, writing nothing", async () => {
      const { workspace, module, planPath, runner } = await planTaskAndService();
      const plan = JSON.parse(await readFile(planPath, "utf8")) as WorkflowPlan;
      await writeFile(planPath, JSON.stringify({ ...plan, inputs: { ...plan.inputs, module: "_localBuild" } }));
      const serviceDir = `${module.sys.cwdPath}/lib/_localBuild`;
      const serviceFiles = await readdir(serviceDir);

      const dryRun = JSON.parse(
        await runner.apply(planPath, { dryRun: true, format: "json", workspace }),
      ) as WorkflowApplyReport;
      const applied = JSON.parse(
        await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
      ) as WorkflowApplyReport;

      expect(dryRun).toMatchObject({ mode: "dry-run", status: "failed", changedFiles: [] });
      expect(applied).toMatchObject({ mode: "apply", status: "failed", changedFiles: [] });
      for (const report of [dryRun, applied])
        expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["workflow-module-not-database"]);
      expect(await readdir(serviceDir)).toEqual(serviceFiles);
    });
  });

  describe("add-mutation", () => {
    const planMutation = async (inputs: WorkflowPlanInputs, { scaffold = true } = {}) => {
      const planned = await planTaskWorkflow(
        { mutation: "archiveTask", ...inputs },
        { workflow: "add-mutation", plan: "archive-task", scaffold },
      );
      return { ...planned, plan: JSON.parse(planned.output) as WorkflowPlan };
    };

    test("refuses to plan without a guard and lists the guards the target reaches", async () => {
      const { plan } = await planMutation({});

      expect(plan.diagnostics).toContainEqual(
        expect.objectContaining({ severity: "error", code: "workflow-input-missing", input: "guard" }),
      );
      expect(plan.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("add-mutation-guard-missing");
      expect(plan.recommendations).toContainEqual(
        expect.objectContaining({ code: "add-mutation-guard-choices", message: expect.stringContaining("Public") }),
      );
    });

    test("refuses an unknown guard and None at plan time", async () => {
      const { plan } = await planMutation({ guard: "Nobody,None" });

      expect(plan.diagnostics).toContainEqual(
        expect.objectContaining({ severity: "error", code: "add-mutation-guard-unknown", input: "guard" }),
      );
      expect(plan.diagnostics).toContainEqual(expect.objectContaining({ code: "add-mutation-guard-none" }));
    });

    test("refuses a CRUD name, and a name the module already declares", async () => {
      const reserved = await planMutation({ mutation: "updateTask", guard: "Public" });
      expect(reserved.plan.diagnostics).toContainEqual(
        expect.objectContaining({ severity: "error", code: "add-mutation-name-reserved", input: "mutation" }),
      );

      const { root, workspace, planPath, runner } = await planMutation({ guard: "Public" });
      const applied = JSON.parse(
        await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
      ) as WorkflowApplyReport;
      expect(applied.status).toBe("passed");
      const replanned = JSON.parse(
        await runner.plan(
          "add-mutation",
          { app: "demo", module: "task", mutation: "archiveTask", guard: "Public" },
          { format: "json", workspace, out: path.join(root, ".akan/workflows/plans/again.json") },
        ),
      ) as WorkflowPlan;
      expect(replanned.diagnostics).toContainEqual(
        expect.objectContaining({ severity: "error", code: "add-mutation-name-exists" }),
      );
    });

    test("refuses to plan a module that does not exist yet, pointing at create-module", async () => {
      const { plan } = await planMutation({ guard: "Public" }, { scaffold: false });

      expect(plan.diagnostics).toEqual([
        expect.objectContaining({
          severity: "error",
          code: "workflow-module-missing",
          message: expect.stringContaining("create-module"),
        }),
      ]);
    });

    test("applies with and after into one transaction behind the guarded endpoint", async () => {
      const { root, workspace, module } = track(await createTempModule("task"));
      await new ModuleRunner().createModuleTemplate(module);
      await writeText(
        path.join(root, "apps/demo/srvkit/guards.ts"),
        'import type { Guard } from "akanjs/signal";\n\nexport class Staff implements Guard {\n  canPass() {\n    return true;\n  }\n}\n',
      );
      await writeText(
        path.join(root, "apps/demo/lib/_noti/noti.service.ts"),
        'import { serve } from "akanjs/service";\n\nexport class NotiService extends serve("noti", () => ({})) {\n  async sendArchived(taskId: string) {\n    return taskId;\n  }\n}\n',
      );
      const runner = new WorkflowRunner();
      const planPath = path.join(root, ".akan/workflows/plans/archive.json");
      await runner.plan(
        "add-mutation",
        {
          app: "demo",
          module: "task",
          mutation: "archiveTask",
          guard: "Staff",
          with: "task.getTask",
          after: "noti.sendArchived",
        },
        { format: "json", out: planPath, workspace },
      );

      const report = JSON.parse(
        await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
      ) as WorkflowApplyReport;

      expect(report.status).toBe("passed");
      expect(report.changedFiles.map((file) => file.path)).toContain("apps/demo/lib/task/task.signal.test.ts");
      expect(report.postApplyChecks?.every((check) => check.status === "passed")).toBe(true);
      const service = await module.readFile("task.service.ts");
      expect(service).toContain("notiService: service<srv.NotiService>(),");
      expect(service).toContain("      await this.getTask(task.id);\n");
      expect(service).toContain("      await this.afterCommit(() => this.notiService.sendArchived(task.id));\n");
      expect(await module.readFile("task.signal.ts")).toContain(
        "archiveTask: mutation(cnst.Task, { guards: [Staff] })",
      );
    });
  });

  describe("rename-key", () => {
    const taskPage = [
      'import { fetch } from "@apps/demo/client";',
      "",
      "export default async function Page() {",
      "  const { taskListInPublic } = await fetch.initTaskInPublic();",
      "  return taskListInPublic.length;",
      "}",
      "",
    ].join("\n");
    const setUpTask = async () => {
      const { root, workspace, module } = track(await createTempModule("task"));
      await new ModuleRunner().createModuleTemplate(module);
      await writeText(path.join(root, "apps/demo/page/tasks.tsx"), taskPage);
      const runner = new WorkflowRunner();
      const planPath = path.join(root, ".akan/workflows/plans/rename.json");
      const plan = async (inputs: WorkflowPlanInputs) =>
        JSON.parse(
          await runner.plan(
            "rename-key",
            { app: "demo", module: "task", ...inputs },
            { format: "json", out: planPath, workspace },
          ),
        ) as WorkflowPlan;
      const apply = async () =>
        JSON.parse(
          await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
        ) as WorkflowApplyReport;
      return { root, module, plan, apply };
    };

    test("renames a slice key with every derived name and its dictionary entry", async () => {
      const { root, module, plan, apply } = await setUpTask();
      const planned = await plan({ slice: "inPublic", to: "inFeed" });
      expect(planned.diagnostics).toEqual([]);
      expect(planned.predictedChanges.map((change) => change.target)).toEqual([
        "apps/demo/lib/task/task.dictionary.ts",
        "apps/demo/lib/task/task.signal.ts",
        "apps/demo/page/tasks.tsx",
      ]);

      const report = await apply();

      expect(report.status).toBe("passed");
      expect(report.changedFiles.map((file) => file.path)).toEqual(
        planned.predictedChanges.map((change) => change.target),
      );
      expect(await module.readFile("task.signal.ts")).toContain("  inFeed: init({ guards: [Public] })");
      expect(await module.readFile("task.dictionary.ts")).toContain('    inFeed: fn(["Task In Public"');
      expect(await readFile(path.join(root, "apps/demo/page/tasks.tsx"), "utf8")).toBe(
        taskPage
          .replace("{ taskListInPublic }", "{ taskListInFeed: taskListInPublic }")
          .replace("initTaskInPublic", "initTaskInFeed"),
      );
    });

    test("renames a Filter query key in the document and the service query it derives", async () => {
      const { module, plan, apply } = await setUpTask();
      const document = await module.readFile("task.document.ts");
      await module.writeFile(
        "task.document.ts",
        document.replace(
          "query: {}",
          'query: {\n    byName: filter().arg("name", String).query((name) => ({ name })),\n  }',
        ),
      );
      const signal = await module.readFile("task.signal.ts");
      await module.writeFile("task.signal.ts", signal.replace("queryAny()", 'queryByName("a")'));

      expect((await plan({ query: "byName", to: "byTitle" })).diagnostics).toEqual([]);
      expect((await apply()).status).toBe("passed");

      expect(await module.readFile("task.document.ts")).toContain("    byTitle: filter()");
      expect(await module.readFile("task.signal.ts")).toContain('this.taskService.queryByTitle("a")');
    });

    test("refuses at plan time a key the module lacks, a key it has, two keys, or a name that is not camelCase", async () => {
      const { module, plan } = await setUpTask();
      const signal = await module.readFile("task.signal.ts");
      await module.writeFile(
        "task.signal.ts",
        signal.replace(
          "  inPublic: init(",
          "  inFeed: init({ guards: [Public] }).exec(function () {\n    return this.taskService.queryAny();\n  }),\n  inPublic: init(",
        ),
      );
      const codesOf = async (inputs: WorkflowPlanInputs) =>
        (await plan(inputs)).diagnostics.map((diagnostic) => diagnostic.code);

      expect(await codesOf({ slice: "inNowhere", to: "inSoon" })).toEqual(["rename-key-source-missing"]);
      expect(await codesOf({ slice: "inPublic", to: "inFeed" })).toEqual(["rename-key-exists"]);
      expect(await codesOf({ slice: "inPublic", query: "byName", to: "inSoon" })).toEqual([
        "rename-key-source-invalid",
      ]);
      expect(await codesOf({ slice: "inPublic", to: "InSoon" })).toEqual(["rename-key-name-invalid"]);
    });
  });

  describe("create-interaction", () => {
    test("plans and applies the hook, the pure class and its test", async () => {
      const { root, workspace, app } = track(await createTempModule("task"));
      const runner = new WorkflowRunner();
      const planPath = path.join(root, ".akan/workflows/plans/board-keys.json");
      const plan = JSON.parse(
        await runner.plan(
          "create-interaction",
          { app: "demo", interaction: "boardKeys" },
          { format: "json", out: planPath, workspace },
        ),
      ) as WorkflowPlan;
      expect(plan.diagnostics).toEqual([]);

      const report = JSON.parse(
        await runner.apply(planPath, { format: "json", workspace, operations: WorkflowRunner.operations(workspace) }),
      ) as WorkflowApplyReport;

      expect(report.status).toBe("passed");
      expect(report.changedFiles.map((file) => file.path)).toEqual([
        "apps/demo/common/boardKeys.ts",
        "apps/demo/common/boardKeys.test.ts",
        "apps/demo/webkit/useBoardKeys.tsx",
      ]);
      expect(await app.readFile("webkit/useBoardKeys.tsx")).toContain("export const useBoardKeys = ");
      const replanned = JSON.parse(
        await runner.plan(
          "create-interaction",
          { app: "demo", interaction: "boardKeys" },
          { format: "json", workspace },
        ),
      ) as WorkflowPlan;
      expect(replanned.diagnostics).toContainEqual(
        expect.objectContaining({ severity: "error", code: "create-interaction-exists" }),
      );
    });

    test("predicts the files a use-prefixed name writes", async () => {
      const { workspace } = track(await createTempModule("task"));
      const plan = JSON.parse(
        await new WorkflowRunner().plan(
          "create-interaction",
          { app: "demo", interaction: "useBoardKeys" },
          { format: "json", workspace },
        ),
      ) as WorkflowPlan;

      expect(workflowPathsForPlan(plan)).toEqual(
        expect.arrayContaining(["apps/demo/common/boardKeys.ts", "apps/demo/webkit/useBoardKeys.tsx"]),
      );
    });
  });
});

describe("akan workflow", () => {
  const workflowCli = async (root: string, args: string[]) => {
    const entry = path.join(root, "cli.ts");
    await writeText(
      entry,
      [
        `import { runCommands } from ${JSON.stringify(Bun.resolveSync("@akanjs/devkit/command", import.meta.dir))};`,
        `import { WorkflowCommand } from ${JSON.stringify(path.join(import.meta.dir, "workflow.command.ts"))};`,
        "await runCommands(WorkflowCommand);",
        "",
      ].join("\n"),
    );
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_")));
    const proc = Bun.spawn(["bun", entry, "workflow", ...args], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, HOME: path.join(root, "home"), GIT_CEILING_DIRECTORIES: path.dirname(root) },
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, code };
  };

  const planThroughCli = async (workflowArgs: string[]) => {
    const { root } = track(await createTempModule("task"));
    const planPath = path.join(root, "plan.json");
    const { stdout, stderr } = await workflowCli(root, [
      "plan",
      ...workflowArgs,
      ...["--app", "demo", "--module", "task", "--out", planPath],
    ]);
    expect(stderr).toBe("");
    expect(stdout).not.toContain("unknown option");
    return JSON.parse(await readFile(planPath, "utf8")) as WorkflowPlan;
  };

  test("passes --surfaces and --include-in-light to the add-field plan inputs", async () => {
    const plan = await planThroughCli([
      "add-field",
      ...["--field", "budget", "--type", "Int", "--surfaces", "template,unit", "--include-in-light"],
    ]);
    expect(plan.inputs).toMatchObject({ surfaces: ["template", "unit"], includeInLight: true });
  }, 60_000);

  test("passes --query and --to to the rename-key plan inputs", async () => {
    const plan = await planThroughCli(["rename-key", "--query", "byName", "--to", "byTitle"]);
    expect(plan.inputs).toMatchObject({ query: "byName", to: "byTitle" });
  }, 60_000);

  test("exits 1 when a plan has an error or an apply or its dry run fails, and 0 when each passes", async () => {
    const exitsOf = async (inputs: WorkflowPlanInputs) => {
      const { root, planPath } = await planTaskWorkflow(inputs);
      const exits: Record<string, number> = {};
      const planned = await workflowCli(root, [
        ...["plan", "add-field", "--app", "demo", "--module", "task", "--format", "json", "--out", planPath],
        ...Object.entries(inputs).flatMap(([input, value]) => [`--${input}`, String(value)]),
      ]);
      exits[`plan ${workflowStatus((JSON.parse(planned.stdout) as WorkflowPlan).diagnostics)}`] = planned.code;
      for (const run of ["dry-run", "apply"]) {
        const { stdout, code } = await workflowCli(root, [
          "apply",
          planPath,
          "--format",
          "json",
          ...(run === "dry-run" ? ["--dry-run"] : []),
        ]);
        exits[`${run} ${(JSON.parse(stdout) as WorkflowApplyReport).status}`] = code;
      }
      return exits;
    };

    expect(await exitsOf({ field: "budget", type: "Number" })).toEqual({
      "plan failed": 1,
      "dry-run failed": 1,
      "apply failed": 1,
    });
    expect(await exitsOf({ field: "priority", type: "String" })).toEqual({
      "plan passed": 0,
      "dry-run passed": 0,
      "apply passed": 0,
    });
  }, 120_000);

  test("prints only the report on stdout with --format json, and keeps the text mode's log lines", async () => {
    const { root } = track(await createTempModule("task"));
    const applyModule = async (module: string, format: string[]) => {
      const planPath = path.join(root, `.akan/workflows/plans/${module}.json`);
      await workflowCli(root, ["plan", "create-module", "--app", "demo", "--module", module, "--out", planPath]);
      return await workflowCli(root, ["apply", planPath, ...format]);
    };

    const json = await applyModule("note", ["--format", "json"]);
    const report = JSON.parse(json.stdout) as WorkflowApplyReport;
    const validated = await workflowCli(root, ["validate", report.applyReportPath ?? "", "--format", "json"]);
    const text = await applyModule("memo", []);

    expect(report).toMatchObject({ workflow: "create-module", status: "passed" });
    expect(json.stderr).toContain("File Create:");
    expect(JSON.parse(validated.stdout)).toMatchObject({ mode: "validate" });
    expect(text.stdout).toContain("File Create:");
    expect(text.stdout).toContain("# Workflow Apply: create-module");
  }, 120_000);

  test("exits 1 when validate fails, and 0 when it passes or only baseline blockers remain", async () => {
    const { root, workspace } = track(await createTempModule("task"));
    const missingRun = await workflowCli(root, ["validate", "validation-missing", "--format", "json"]);
    expect(missingRun.code).toBe(1);
    expect(missingRun.stdout).toContain('"code": "workflow-validation-source-read-failed"');

    const validateReport = spyOn(CommandContainer.get(WorkflowRunner), "validateReport");
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    const exitCode = process.exitCode;
    try {
      const exits: Record<string, number | string | undefined> = {};
      for (const overallStatus of [
        "failed",
        "blocked-by-workspace-config",
        "blocked-by-environment",
        "passed-with-baseline-blockers",
        "passed",
      ] as const) {
        process.exitCode = 0;
        const status = overallStatus === "passed" ? "passed" : "failed";
        validateReport.mockResolvedValue({ status, overallStatus } as WorkflowValidationRunReport);
        await CommandContainer.get(WorkflowScript).workflow("validate", "run-1", {}, { format: "json", workspace });
        exits[overallStatus] = process.exitCode;
      }
      expect(exits).toEqual({
        failed: 1,
        "blocked-by-workspace-config": 1,
        "blocked-by-environment": 1,
        "passed-with-baseline-blockers": 0,
        passed: 0,
      });
    } finally {
      validateReport.mockRestore();
      printed.mockRestore();
      process.exitCode = exitCode ?? 0;
    }
  }, 60_000);
});
