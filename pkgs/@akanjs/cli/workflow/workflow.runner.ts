import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { CommandContainer, runner, type Workspace } from "@akanjs/devkit/command";
import { AkanContextAnalyzer } from "@akanjs/devkit/context/akanContext";
import { WorkspaceExecutor } from "@akanjs/devkit/executors";
import {
  compactWorkflowInputs,
  createDryRunWorkflowApplyReport,
  createWorkflowApplyReport,
  createWorkflowBaselineSummary,
  createWorkflowPlan,
  createWorkflowValidationRunReport,
  getSysRoot,
  getWorkflowSpec,
  inspectWorkflowPlan,
  jsonText,
  listWorkflowSpecs,
  readWorkflowRunArtifact,
  renderWorkflowApply,
  renderWorkflowExplain,
  renderWorkflowList,
  renderWorkflowPlan,
  renderWorkflowRunArtifact,
  renderWorkflowValidation,
  resolveWorkflowSys,
  type WorkflowApplyCommand,
  type WorkflowApplyReport,
  workflowCommandsForPlan,
  type WorkflowDiagnostic,
  WorkflowExecutor,
  type WorkflowFailureScope,
  type WorkflowFormat,
  type WorkflowKnownBlocker,
  workflowPathsForPlan,
  type WorkflowPlan,
  workflowPlanApproval,
  type WorkflowPlanInputs,
  type WorkflowPrimitiveOperations,
  type WorkflowRunArtifact,
  type WorkflowSpec,
  workflowStatus,
  workflowTargetDiagnostics,
  type WorkflowValidationCommandExecutor,
  type WorkflowValidationKind,
  type WorkflowValidationRunReport,
  writeWorkflowRunArtifact,
} from "@akanjs/devkit/workflow";
import { workflowSpecs } from "@akanjs/devkit/workflow/specs";
import { isRecord } from "akanjs/common";
import { ModuleScript } from "../module/module.script";
import { PrimitiveScript } from "../primitive/primitive.script";
import { isWorkspaceTarget, spawnAkan } from "../repair/repair.runner";
import { ScalarScript } from "../scalar/scalar.script";

const resolvePath = (filePath: string) => (path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath));

const isWorkflowPlan = (value: unknown): value is WorkflowPlan => {
  if (!isRecord(value)) return false;
  return value.schemaVersion === 1 && value.mode === "plan" && typeof value.workflow === "string";
};

const isWorkflowApplyReport = (value: unknown): value is WorkflowApplyReport => {
  if (!isRecord(value)) return false;
  return (
    value.schemaVersion === 1 && (value.mode === "apply" || value.mode === "dry-run") && isWorkflowPlan(value.plan)
  );
};

const isWorkflowRunArtifact = (value: unknown): value is WorkflowRunArtifact => {
  if (!isRecord(value)) return false;
  return value.schemaVersion === 1 && (typeof value.mode === "string" || typeof value.command === "string");
};

const failedPlan = (workflow: string, diagnostics: WorkflowApplyReport["diagnostics"]): WorkflowPlan => ({
  schemaVersion: 1,
  workflow,
  mode: "plan",
  inputs: {},
  optionalSurfaces: {},
  steps: [],
  predictedChanges: [],
  validation: [],
  diagnostics,
  recommendations: [],
  requiresApproval: true,
  approval: workflowPlanApproval,
});

const refusedApplyReport = (
  workflow: string,
  diagnostics: WorkflowDiagnostic[],
  { plan, mode = "apply" }: { plan?: WorkflowPlan; mode?: WorkflowApplyReport["mode"] } = {},
) =>
  createWorkflowApplyReport({
    workflow,
    mode,
    changedFiles: [],
    generatedFiles: [],
    commands: [],
    diagnostics,
    nextActions: [],
    plan: plan ?? failedPlan(workflow, diagnostics),
  });

const failedApplyReport = (workflow: string, code: string, message: string, plan?: WorkflowPlan) =>
  refusedApplyReport(workflow, [{ severity: "error", code, message }], { plan });

const inferValidationKind = (command: WorkflowApplyCommand): WorkflowValidationKind => {
  if (command.kind) return command.kind;
  if (/\bakan\s+verify\b/.test(command.command)) return "verify";
  if (/\bakan\s+sync\b/.test(command.command)) return "sync";
  if (/\bakan\s+lint\b/.test(command.command)) return "lint";
  if (/\bakan\s+typecheck\b/.test(command.command)) return "typecheck";
  if (/\bakan\s+doctor\b/.test(command.command)) return "doctor";
  return "custom";
};

const classifyValidationFailure = (
  command: WorkflowApplyCommand,
  error: { code?: number | null; stdout?: string; stderr?: string; message?: string },
): WorkflowFailureScope => {
  const output = `${error.stdout ?? ""}\n${error.stderr ?? ""}\n${error.message ?? ""}`.toLowerCase();
  if (error.code === 127 || output.includes("command not found") || output.includes("bun: command not found")) {
    return "environment";
  }
  if (
    output.includes("bunfig.toml") ||
    output.includes("oxlint.config") ||
    output.includes("configuration file") ||
    output.includes("invalid configuration") ||
    output.includes("failed to load")
  ) {
    return "workspace-config";
  }
  const kind = inferValidationKind(command);
  if (kind === "verify" || kind === "lint" || kind === "typecheck" || kind === "sync") return "source-change";
  return "unknown";
};

const defaultValidationExecutor =
  (workspace: Workspace): WorkflowValidationCommandExecutor =>
  async (command) => {
    const base = { command: command.command, reason: command.reason, kind: inferValidationKind(command) };
    try {
      return { ...base, status: "passed", exitCode: 0, stdout: await spawnAkan(workspace, command.command) };
    } catch (error) {
      const commandError = error as { code?: number | null; stdout?: string; stderr?: string; message?: string };
      return {
        ...base,
        status: "failed",
        exitCode: commandError.code ?? 1,
        failureScope: classifyValidationFailure(command, commandError),
        stdout: commandError.stdout,
        stderr: commandError.stderr ?? commandError.message,
      };
    }
  };

const readJsonFile = async (filePath: string) => JSON.parse(await readFile(resolvePath(filePath), "utf8"));

const toMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const inputShapeCodes = new Set(["workflow-input-invalid", "workflow-input-not-allowed"]);

const inputErrorsOf = (spec: WorkflowSpec, plan: WorkflowPlan): WorkflowDiagnostic[] => {
  try {
    return createWorkflowPlan(spec, isRecord(plan.inputs) ? plan.inputs : {}).diagnostics.filter((diagnostic) =>
      inputShapeCodes.has(diagnostic.code),
    );
  } catch (error) {
    return [{ severity: "error", code: "workflow-input-invalid", message: toMessage(error) }];
  }
};

//? A plan or report file is plain JSON anyone can write, so what runs is rebuilt from the spec, never read from it.
const specValidationOf = async (workspace: Workspace, plan: WorkflowPlan | undefined) => {
  if (!plan) return { commands: [] as WorkflowApplyCommand[], diagnostics: [] as WorkflowDiagnostic[] };
  const refused = (code: string, message: string) => ({
    commands: [] as WorkflowApplyCommand[],
    diagnostics: [{ severity: "error" as const, code, message }],
  });
  const spec = getWorkflowSpec(workflowSpecs, plan.workflow);
  if (!spec) return refused("workflow-unknown", `Unknown workflow in plan: ${JSON.stringify(plan.workflow)}.`);
  const target = plan.inputs.app;
  if (typeof target !== "string" || !(await isWorkspaceTarget(workspace, target)))
    return refused(
      "workflow-target-missing",
      `Workflow plan input "app" is not an app or library of this workspace: ${JSON.stringify(target)}.`,
    );
  return {
    commands: workflowCommandsForPlan({ ...plan, inputs: { app: target }, validation: spec.validation }),
    diagnostics: [] as WorkflowDiagnostic[],
  };
};

const workflowDiagnosticFromDoctor = (
  {
    severity,
    code,
    message,
    scope,
    context,
  }: Pick<WorkflowDiagnostic, "severity" | "code" | "message" | "scope" | "context">,
  fallbackScope: "baseline" | "workflow",
): WorkflowDiagnostic => {
  const resolvedScope = scope ?? fallbackScope;
  const failureScope =
    resolvedScope === "baseline" ? "workspace-config" : resolvedScope === "workflow" ? "source-change" : "unknown";
  return { severity, code, message, scope: resolvedScope, failureScope, context };
};

interface BaselineBlockerCache {
  schemaVersion: 1;
  workflow: string;
  blockers: {
    fingerprint: string;
    code: string;
    message: string;
    failureScope: WorkflowFailureScope;
    command?: string;
    kind?: WorkflowValidationKind;
    lastSeenAt: string;
  }[];
}

const baselineBlockerCachePath = (workflow: string) => `.akan/workflows/baseline/${workflow}.json`;

const blockerFingerprint = (blocker: WorkflowKnownBlocker) =>
  [blocker.failureScope, blocker.code, blocker.command ?? "", blocker.kind ?? "", blocker.message].join("|");

const applyBaselineBlockerCache = async (workspace: Workspace, report: WorkflowValidationRunReport) => {
  const cacheableBlockers = report.knownBlockers.filter(
    (blocker) => blocker.failureScope === "workspace-config" || blocker.failureScope === "environment",
  );
  if (cacheableBlockers.length === 0) return report;

  const cachePath = baselineBlockerCachePath(report.workflow);
  const cached = ((await workspace.exists(cachePath))
    ? ((await workspace.readJson(cachePath)) as BaselineBlockerCache)
    : null) ?? { schemaVersion: 1, workflow: report.workflow, blockers: [] };
  const knownFingerprints = new Set(cached.blockers.map((blocker) => blocker.fingerprint));
  const now = new Date().toISOString();
  const blockers = new Map(cached.blockers.map((blocker) => [blocker.fingerprint, blocker]));

  for (const blocker of cacheableBlockers) {
    const fingerprint = blockerFingerprint(blocker);
    blockers.set(fingerprint, {
      fingerprint,
      code: blocker.code,
      message: blocker.message,
      failureScope: blocker.failureScope,
      command: blocker.command,
      kind: blocker.kind,
      lastSeenAt: now,
    });
  }

  await workspace.writeFile(
    cachePath,
    jsonText({ schemaVersion: 1, workflow: report.workflow, blockers: [...blockers.values()] }),
    { silent: true },
  );

  const knownBlockers = report.knownBlockers.map((blocker) => {
    if (!knownFingerprints.has(blockerFingerprint(blocker))) return blocker;
    return {
      ...blocker,
      known: true,
      message: `Known baseline blocker, unrelated to this source change: ${blocker.message}`,
    };
  });
  return {
    ...report,
    knownBlockers,
    baselineSummary: {
      ...report.baselineSummary,
      knownBlockerCount: knownBlockers.filter((blocker) => blocker.known).length,
    },
  };
};

const withBaselineDetailsPolicy = (report: WorkflowValidationRunReport, includeBaselineDetails: boolean) => {
  const baselineDiagnostics = report.baselineDiagnostics ?? [];
  return {
    ...report,
    baselineSummary: createWorkflowBaselineSummary(baselineDiagnostics, {
      detailsIncluded: includeBaselineDetails,
      knownBlockerCount: report.knownBlockers.filter((blocker) => blocker.known).length,
    }),
    baselineDiagnostics: includeBaselineDetails ? baselineDiagnostics : [],
  };
};

export class WorkflowRunner extends runner("workflow") {
  static operations(workspace: Workspace): WorkflowPrimitiveOperations {
    return {
      workspace,
      createModule: (sys, module) => CommandContainer.get(ModuleScript).createModuleTemplate(sys, module),
      createScalar: (sys, scalar) => CommandContainer.get(ScalarScript).createScalar(sys, scalar),
      createUi: (input) => CommandContainer.get(PrimitiveScript).createUi(workspace, input),
      addField: (input) => CommandContainer.get(PrimitiveScript).addField(workspace, input),
      addEnumField: (input) => CommandContainer.get(PrimitiveScript).addEnumField(workspace, input),
      addMutation: (input) => CommandContainer.get(PrimitiveScript).addMutation(workspace, input),
      addSlice: (input) => CommandContainer.get(PrimitiveScript).addSlice(workspace, input),
      renameKey: (input) => CommandContainer.get(PrimitiveScript).renameKey(workspace, input),
      createInteraction: (input) => CommandContainer.get(PrimitiveScript).createInteraction(workspace, input),
    };
  }

  list({ format = "markdown" }: { format?: WorkflowFormat } = {}) {
    const workflows = listWorkflowSpecs(workflowSpecs);
    if (format === "json")
      return jsonText({
        schemaVersion: 1,
        workflows: workflows.map(({ name, description, whenToUse, replacesRules = [] }) => ({
          name,
          description,
          whenToUse,
          replacesRules,
        })),
      });
    return renderWorkflowList(workflows);
  }

  explain(workflow: string, { format = "markdown" }: { format?: WorkflowFormat } = {}) {
    const spec = getWorkflowSpec(workflowSpecs, workflow);
    if (!spec) throw new Error(`Unknown workflow: ${workflow}. Run \`akan workflow list\` to see available workflows.`);
    return format === "json" ? jsonText(spec) : renderWorkflowExplain(spec);
  }

  async plan(
    workflow: string,
    inputs: WorkflowPlanInputs,
    { format = "markdown", ...options }: { format?: WorkflowFormat; out?: string | null; workspace?: Workspace } = {},
  ) {
    const plan = await this.planReport(workflow, inputs, options);
    return format === "json" ? jsonText(plan) : renderWorkflowPlan(plan);
  }

  static async #tryEdit(workspace: Workspace, spec: WorkflowSpec, plan: WorkflowPlan): Promise<WorkflowPlan> {
    if (spec.name !== "add-field" && spec.name !== "add-enum-field") return plan;
    if (workflowStatus(plan.diagnostics) === "failed") return plan;
    const primitives = CommandContainer.get(PrimitiveScript);
    const operations: WorkflowPrimitiveOperations = {
      ...WorkflowRunner.operations(workspace),
      addField: (input) => primitives.addField(workspace, input, { dryRun: true }),
      addEnumField: (input) => primitives.addEnumField(workspace, input, { dryRun: true }),
    };
    const results = await Promise.all(spec.steps.map(async (step) => await step.run?.(plan, operations)));
    const errors = results
      .flatMap((result) => result?.diagnostics ?? [])
      .filter((diagnostic) => diagnostic.severity === "error");
    if (!errors.length) return plan;
    return { ...plan, predictedChanges: [], recommendations: [], diagnostics: [...plan.diagnostics, ...errors] };
  }

  async planReport(
    workflow: string,
    inputs: WorkflowPlanInputs,
    { out = null, workspace }: { out?: string | null; workspace?: Workspace } = {},
  ): Promise<WorkflowPlan> {
    const spec = getWorkflowSpec(workflowSpecs, workflow);
    if (!spec) throw new Error(`Unknown workflow: ${workflow}. Run \`akan workflow list\` to see available workflows.`);
    const target = workspace ?? WorkspaceExecutor.fromRoot();
    const planned = createWorkflowPlan(spec, compactWorkflowInputs(inputs));
    const plan = await WorkflowRunner.#tryEdit(target, spec, await inspectWorkflowPlan(target, spec, planned));
    if (out) {
      const outPath = resolvePath(out);
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(outPath, jsonText(plan));
    }
    return plan;
  }

  async apply(
    planPath: string,
    {
      format = "markdown",
      ...options
    }: {
      dryRun?: boolean;
      format?: WorkflowFormat;
      operations?: WorkflowPrimitiveOperations;
      workspace?: Workspace;
    } = {},
  ) {
    return renderWorkflowApply(await this.applyReport(planPath, options), format);
  }

  async applyReport(
    planPath: string,
    {
      dryRun = false,
      operations,
      workspace,
    }: { dryRun?: boolean; operations?: WorkflowPrimitiveOperations; workspace?: Workspace } = {},
  ): Promise<WorkflowApplyReport> {
    const recordApplyReport = async (report: WorkflowApplyReport) => {
      if (!workspace) return report;
      const { artifact } = await writeWorkflowRunArtifact(workspace, report);
      return artifact as WorkflowApplyReport;
    };
    let plan: WorkflowPlan;
    try {
      const parsed = await readJsonFile(planPath);
      if (!isWorkflowPlan(parsed))
        return await recordApplyReport(
          failedApplyReport("unknown", "workflow-plan-invalid", `Workflow plan file is invalid: ${planPath}.`),
        );
      plan = parsed;
    } catch (error) {
      const message = `Could not read workflow plan file: ${planPath}. ${error instanceof Error ? error.message : ""}`;
      return await recordApplyReport(failedApplyReport("unknown", "workflow-plan-read-failed", message.trim()));
    }

    const spec = getWorkflowSpec(workflowSpecs, plan.workflow);
    if (!spec) {
      const message = `Unknown workflow in plan: ${plan.workflow}.`;
      return await recordApplyReport(failedApplyReport(plan.workflow, "workflow-unknown", message, plan));
    }
    const inputErrors = inputErrorsOf(spec, plan);
    if (inputErrors.length) {
      const message = inputErrors.map((diagnostic) => diagnostic.message).join(" ");
      return await recordApplyReport(failedApplyReport(plan.workflow, "workflow-plan-inputs-invalid", message, plan));
    }
    const target = workspace ?? WorkspaceExecutor.fromRoot();
    const targetErrors = await workflowTargetDiagnostics(target, spec, plan.inputs);
    if (targetErrors.length)
      return await recordApplyReport(
        refusedApplyReport(plan.workflow, targetErrors, { plan, mode: dryRun ? "dry-run" : "apply" }),
      );
    //? Read again from the workspace: the plan file is plain JSON, and an older one has no root at all.
    const sys = await resolveWorkflowSys(target, typeof plan.inputs.app === "string" ? plan.inputs.app : null);
    plan = {
      ...plan,
      ...(sys ? { targetRoot: getSysRoot(sys) } : {}),
      steps: spec.steps,
      validation: spec.validation,
    };
    if (dryRun) return await recordApplyReport(createDryRunWorkflowApplyReport(plan));
    if (!operations) {
      const message = "Workflow apply requires the primitive operations its steps run.";
      return await recordApplyReport(failedApplyReport(plan.workflow, "workflow-operations-missing", message, plan));
    }
    return await recordApplyReport(await new WorkflowExecutor(operations, workspace).apply(plan));
  }

  async validate(
    runIdOrPlan: string,
    {
      format = "markdown",
      ...options
    }: {
      format?: WorkflowFormat;
      workspace: Workspace;
      execute?: WorkflowValidationCommandExecutor;
      includeBaselineDetails?: boolean;
    },
  ) {
    return renderWorkflowValidation(await this.validateReport(runIdOrPlan, options), format);
  }

  async validateReport(
    runIdOrPlan: string,
    {
      workspace,
      execute,
      includeBaselineDetails = false,
    }: { workspace: Workspace; execute?: WorkflowValidationCommandExecutor; includeBaselineDetails?: boolean },
  ): Promise<WorkflowValidationRunReport> {
    const loaded = await this.loadValidationTarget(runIdOrPlan, workspace);
    const trusted = await specValidationOf(workspace, loaded.plan);
    const doctor = await AkanContextAnalyzer.doctor(workspace, {
      strict: true,
      runIdOrPlan,
      changedFiles: loaded.changedFiles,
    });
    const report = withBaselineDetailsPolicy(
      await applyBaselineBlockerCache(
        workspace,
        await createWorkflowValidationRunReport({
          workflow: loaded.plan?.workflow ?? loaded.workflow,
          source: loaded.source,
          plan: loaded.plan,
          commands: trusted.commands,
          execute: execute ?? defaultValidationExecutor(workspace),
          diagnostics: [...loaded.diagnostics, ...trusted.diagnostics],
          baselineDiagnostics: (doctor.baselineDiagnostics ?? []).map((diagnostic) =>
            workflowDiagnosticFromDoctor(diagnostic, "baseline"),
          ),
          workflowDiagnostics: (doctor.workflowDiagnostics ?? []).map((diagnostic) =>
            workflowDiagnosticFromDoctor(diagnostic, "workflow"),
          ),
          repairActions: loaded.repairActions,
        }),
      ),
      includeBaselineDetails,
    );
    await writeWorkflowRunArtifact(workspace, report);
    return report;
  }

  async report(runId: string, { format = "markdown", workspace }: { format?: WorkflowFormat; workspace: Workspace }) {
    try {
      return renderWorkflowRunArtifact(await readWorkflowRunArtifact(workspace, runId), format);
    } catch (error) {
      const report = await createWorkflowValidationRunReport({
        runId,
        workflow: "unknown",
        source: { type: "run-report", runId },
        commands: [],
        execute: async (command) => ({
          command: command.command,
          reason: command.reason,
          status: "failed",
          exitCode: 1,
        }),
        diagnostics: [
          {
            severity: "error",
            code: "workflow-run-read-failed",
            message:
              `Could not read workflow run report: ${runId}. ${error instanceof Error ? error.message : ""}`.trim(),
          },
        ],
      });
      return renderWorkflowValidation(report, format);
    }
  }

  async loadValidationTarget(runIdOrPlan: string, workspace: Workspace) {
    const unreadable = (code: string, message: string) => ({
      workflow: "unknown",
      source: { type: "run-report" as const, runId: runIdOrPlan },
      plan: undefined,
      commands: [] as WorkflowApplyCommand[],
      diagnostics: [{ severity: "error" as const, code, message }],
      changedFiles: [],
      repairActions: [],
    });
    const loadFromArtifact = (artifact: WorkflowRunArtifact, sourcePath: string) => {
      if (isWorkflowApplyReport(artifact)) {
        return {
          workflow: artifact.workflow,
          source: { type: "apply-report" as const, path: sourcePath, runId: artifact.runId },
          plan: artifact.plan,
          commands: artifact.recommendedValidationCommands.length
            ? artifact.recommendedValidationCommands
            : workflowCommandsForPlan(artifact.plan),
          diagnostics: artifact.diagnostics,
          changedFiles: artifact.changedFiles.map((file) => file.path),
          repairActions: [],
        };
      }
      if ("mode" in artifact && artifact.mode === "validate") {
        return {
          workflow: artifact.workflow,
          source: { type: "run-report" as const, runId: artifact.runId },
          plan: artifact.plan,
          commands: artifact.plan ? workflowCommandsForPlan(artifact.plan) : [],
          diagnostics: artifact.diagnostics,
          changedFiles: [],
          repairActions: artifact.repairActions,
        };
      }
      return unreadable(
        "workflow-validation-source-unsupported",
        `Workflow validation source is not supported: ${runIdOrPlan}.`,
      );
    };

    try {
      const parsed = await readJsonFile(runIdOrPlan);
      if (isWorkflowPlan(parsed)) {
        return {
          workflow: parsed.workflow,
          source: { type: "plan" as const, path: resolvePath(runIdOrPlan) },
          plan: parsed,
          commands: workflowCommandsForPlan(parsed),
          diagnostics: parsed.diagnostics,
          changedFiles: workflowPathsForPlan(parsed),
          repairActions: [],
        };
      }
      if (isWorkflowRunArtifact(parsed)) return loadFromArtifact(parsed, resolvePath(runIdOrPlan));
    } catch {
      // If it is not a readable path, treat it as a run id below.
    }

    try {
      const artifact = await readWorkflowRunArtifact(workspace, runIdOrPlan);
      return loadFromArtifact(artifact, runIdOrPlan);
    } catch (error) {
      const message = `Could not read workflow validation source: ${runIdOrPlan}. ${error instanceof Error ? error.message : ""}`;
      return unreadable("workflow-validation-source-read-failed", message.trim());
    }
  }
}
