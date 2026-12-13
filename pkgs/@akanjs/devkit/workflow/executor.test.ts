import { describe, expect, test } from "bun:test";
import { WorkflowExecutor } from "./executor";
import type {
  PrimitiveChangedFile,
  WorkflowDiagnostic,
  WorkflowPlan,
  WorkflowPrimitiveOperations,
  WorkflowStep,
  WorkflowStepResult,
} from "./types";

const step = (id: string, run?: WorkflowStep["run"]): WorkflowStep => ({
  id,
  tool: `tool:${id}`,
  title: id,
  description: id,
  ...(run ? { run } : {}),
});

// Not a cast partial: `apply` reads `validation` before the first step, so a missing field fails only at runtime.
const planOf = (steps: WorkflowStep[], diagnostics: WorkflowDiagnostic[] = []): WorkflowPlan => ({
  schemaVersion: 1,
  workflow: "add-field",
  mode: "plan",
  inputs: {},
  optionalSurfaces: {},
  steps,
  predictedChanges: [],
  validation: [],
  diagnostics,
  recommendations: [],
  requiresApproval: true,
});

const changed = (path: string): PrimitiveChangedFile => ({ path, action: "modify", reason: "test" });

const operations = {} as WorkflowPrimitiveOperations;

const recordingSteps = (results: Record<string, WorkflowStepResult | undefined> = {}) => {
  const calls: string[] = [];
  const running = (id: string) =>
    step(id, async () => {
      calls.push(id);
      return results[id];
    });
  return { calls, running };
};

describe("WorkflowExecutor.apply", () => {
  test("runs no step when the plan already carries an error diagnostic", async () => {
    const { calls, running } = recordingSteps();
    const plan = planOf([running("one")], [{ severity: "error", code: "plan-invalid", message: "bad inputs" }]);

    const report = await new WorkflowExecutor(operations).apply(plan);

    expect(calls).toEqual([]);
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain("plan-invalid");
  });

  test("a warning in the plan does not stop the steps", async () => {
    const { calls, running } = recordingSteps();
    const plan = planOf([running("one")], [{ severity: "warning", code: "plan-note", message: "heads up" }]);

    await new WorkflowExecutor(operations).apply(plan);

    expect(calls).toEqual(["one"]);
  });

  test("hands each step's run the plan and the primitive operations", async () => {
    const seen: [WorkflowPlan, WorkflowPrimitiveOperations][] = [];
    const plan = planOf([
      step("one", async (received, ops) => {
        seen.push([received, ops]);
        return undefined;
      }),
    ]);

    await new WorkflowExecutor(operations).apply(plan);

    expect(seen).toEqual([[plan, operations]]);
    expect(seen[0]?.[1]).toBe(operations);
  });

  test("a step without a run is skipped, and the steps after it still run", async () => {
    const { calls, running } = recordingSteps();

    const report = await new WorkflowExecutor(operations).apply(
      planOf([running("first"), step("inspect"), running("third")]),
    );

    expect(calls).toEqual(["first", "third"]);
    expect(report.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  test("accumulates changed files and diagnostics across steps, and stops at the first error", async () => {
    const { calls, running } = recordingSteps({
      a: { changedFiles: [changed("apps/demo/lib/task/task.constant.ts")] },
      b: {
        changedFiles: [changed("apps/demo/lib/task/task.dictionary.ts")],
        diagnostics: [{ severity: "error", code: "step-failed", message: "no such module" }],
      },
      c: { changedFiles: [changed("never-reached.ts")] },
    });

    const report = await new WorkflowExecutor(operations).apply(planOf([running("a"), running("b"), running("c")]));

    expect(calls).toEqual(["a", "b"]);
    expect(report.changedFiles.map((file) => file.path)).toEqual([
      "apps/demo/lib/task/task.constant.ts",
      "apps/demo/lib/task/task.dictionary.ts",
    ]);
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain("step-failed");
  });

  test("a run that answers nothing is not an error", async () => {
    const { calls, running } = recordingSteps();
    const report = await new WorkflowExecutor(operations).apply(planOf([running("silent")]));

    expect(calls).toEqual(["silent"]);
    expect(report.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(report.changedFiles).toEqual([]);
  });
});
