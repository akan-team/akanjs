import { runner, type Workspace } from "@akanjs/devkit/command";
import { AkanContextAnalyzer } from "@akanjs/devkit/context/akanContext";
import { FmtConfig } from "@akanjs/devkit/lint/fmtConfig";
import { FmtMigration } from "@akanjs/devkit/lint/fmtMigration";
import { LintMigration, type LintMigrationLeftover } from "@akanjs/devkit/lint/lintMigration";
import {
  createRepairReport,
  generatedFilePathsForTarget,
  isWorkflowModuleName,
  isWorkflowSysName,
  renderRepairReport,
  type RepairAction,
  type RepairReport,
  type WorkflowDiagnostic,
  type WorkflowFormat,
  type WorkflowValidationCommandExecutor,
  writeGeneratedSyncState,
  writeWorkflowRunArtifact,
} from "@akanjs/devkit/workflow";
import { GitHooks } from "@akanjs/devkit/workspace/gitHooks";
export type RepairKind = RepairAction["kind"];

const akanArgPattern = /^(?:--?[a-z][a-zA-Z0-9-]*|[A-Za-z0-9@_][A-Za-z0-9@._/:,=-]*)$/;

export const akanCommandArgs = (command: string): string[] | null => {
  if (/[^\x20-\x7e]/.test(command)) return null;
  const [head, ...args] = command.trim().split(/ +/);
  if (head !== "akan" || args.length === 0) return null;
  return args.every((arg) => akanArgPattern.test(arg) && !arg.includes("..")) ? args : null;
};

//? Commands come from plan files and MCP arguments, so they run as argv and never through a shell.
export const spawnAkan = async (workspace: Workspace, command: string) => {
  const args = akanCommandArgs(command);
  if (!args)
    throw Object.assign(
      new Error(`Not run: only an akan command with plain arguments runs here, not ${JSON.stringify(command)}.`),
      {
        code: 2,
      },
    );
  return await workspace.spawn("bun", ["run", "akan", ...args], { cwd: workspace.workspaceRoot });
};

export const isWorkspaceTarget = async (
  workspace: Workspace,
  target: string,
  { withPkgs = false }: { withPkgs?: boolean } = {},
) => {
  const [apps, libs] = await workspace.getSyss();
  if (isWorkflowSysName(target) && (apps.includes(target) || libs.includes(target))) return true;
  return withPkgs && (await workspace.getPkgs()).includes(target);
};

const defaultExecutor =
  (workspace: Workspace): WorkflowValidationCommandExecutor =>
  async (command) => {
    const base = { command: command.command, reason: command.reason };
    try {
      return { ...base, status: "passed", exitCode: 0, stdout: await spawnAkan(workspace, command.command) };
    } catch (error) {
      const commandError = error as { code?: number | null; stdout?: string; stderr?: string; message?: string };
      return {
        ...base,
        status: "failed",
        exitCode: commandError.code ?? 1,
        stdout: commandError.stdout,
        stderr: commandError.stderr ?? commandError.message,
      };
    }
  };

const targetMissing = (input: string): WorkflowDiagnostic => ({
  severity: "error",
  code: "repair-input-missing",
  input,
  message: `Repair command requires "${input}".`,
});

const repairInputNouns: Record<string, string> = {
  app: "an app or library of this workspace",
  target: "an app, library or package of this workspace",
  module: "a module name",
};

const targetUnknown = (input: string, value: string): WorkflowDiagnostic => ({
  severity: "error",
  code: "repair-input-unknown",
  input,
  message: `Repair input "${input}" is not ${repairInputNouns[input] ?? "a known name"}: ${JSON.stringify(value)}.`,
});

const leftoverMessage = (leftover: LintMigrationLeftover) => {
  const { path: file, line } = leftover;
  if (!("biomeRule" in leftover))
    return leftover.why === "format-file"
      ? `${file}:${line} biome-ignore-all is still there: bun fmt has no whole-file comment, so add the file to ignorePatterns in bunfig.toml before formatting, with a \\ before each [ and ] of its path, and delete this comment.`
      : `${file}:${line} biome-ignore-start is still there: bun fmt has no range comment, so write // prettier-ignore above each statement to keep as written, and delete this comment and its biome-ignore-end.`;
  const { biomeRule, why, finding } = leftover;
  if (why === "range")
    return `${file}:${line} biome-ignore-start ${biomeRule} is still there: a range is not rewritten, so put /* eslint-disable <rule> -- <reason> */ in its place and /* eslint-enable <rule> */ in place of its biome-ignore-end, naming the rules bun lint reports between them.`;
  if (why === "not-adjacent")
    return `${file}:${line} biome-ignore ${biomeRule} is still there: bun lint reports ${finding?.rule ?? "a rule"} on line ${finding?.line ?? "below"}, not on the line under the comment, so write // eslint-disable-next-line ${finding?.rule ?? "<rule>"} -- <reason> on the line above the reported one and delete this comment.`;
  return `${file}:${line} biome-ignore ${biomeRule} is still there: no bun lint rule reports on the line under it, so it silences nothing and can be deleted.`;
};

const repairAction = (kind: RepairKind, command: string, reason: string, safeToRun: boolean): RepairAction => ({
  kind,
  command,
  reason,
  safeToRun,
});

export interface RepairTarget {
  workspace: Workspace;
  app?: string | null;
  module?: string | null;
  target?: string | null;
  reformat?: boolean;
}

export class RepairRunner extends runner("repair") {
  async repair(
    kind: RepairKind,
    {
      workspace,
      app = null,
      module = null,
      target = null,
      reformat = false,
      format = "markdown",
      execute,
    }: RepairTarget & { format?: WorkflowFormat; execute?: WorkflowValidationCommandExecutor },
  ) {
    const executor = execute ?? defaultExecutor(workspace);
    const report = await this.createRepairReport(kind, {
      workspace,
      app,
      module,
      target,
      reformat,
      execute: executor,
    });
    const { artifact, runId } = await writeWorkflowRunArtifact(workspace, report);
    const reportWithArtifact = artifact as RepairReport;
    if (kind === "generated" && reportWithArtifact.status === "passed" && reportWithArtifact.target) {
      await writeGeneratedSyncState(workspace, {
        schemaVersion: 1,
        target: reportWithArtifact.target,
        status: "passed",
        syncedAt: reportWithArtifact.syncedAt ?? new Date().toISOString(),
        command: `akan sync ${reportWithArtifact.target}`,
        runId,
        generatedFiles: reportWithArtifact.generatedFiles ?? [],
      });
    }
    return renderRepairReport(reportWithArtifact, format);
  }

  async createRepairReport(
    kind: RepairKind,
    {
      workspace,
      app = null,
      module = null,
      target = null,
      reformat = false,
      execute,
    }: RepairTarget & { execute: WorkflowValidationCommandExecutor },
  ): Promise<RepairReport> {
    if (kind === "generated") {
      if (!app) {
        return createRepairReport({ command: "repair generated", kind, diagnostics: [targetMissing("app")] });
      }
      if (!(await isWorkspaceTarget(workspace, app)))
        return createRepairReport({ command: "repair generated", kind, diagnostics: [targetUnknown("app", app)] });
      const command = { command: `akan sync ${app}`, reason: "Refresh generated Akan files from source conventions." };
      const result = await execute(command);
      const [apps] = await workspace.getSyss();
      const targetRoot = `${apps.includes(app) ? "apps" : "libs"}/${app}`;
      return createRepairReport({
        command: "repair generated",
        kind,
        target: app,
        repairActions: [repairAction(kind, command.command, command.reason, true)],
        nextActions: [
          { command: `akan doctor --strict --format json`, reason: "Re-run doctor after generated files refresh." },
        ],
        commands: [result],
        generatedFiles: generatedFilePathsForTarget(targetRoot),
        ...(result.status === "passed" ? { syncedAt: new Date().toISOString() } : {}),
      });
    }

    if (kind === "lint") return await this.#lintReport(workspace, reformat);

    if (kind === "format" || kind === "imports") {
      if (!target) {
        return createRepairReport({ command: `repair ${kind}`, kind, diagnostics: [targetMissing("target")] });
      }
      if (!(await isWorkspaceTarget(workspace, target, { withPkgs: true })))
        return createRepairReport({ command: `repair ${kind}`, kind, diagnostics: [targetUnknown("target", target)] });
      const command = {
        command: `akan lint ${target}`,
        reason: "Run the lint fix path, which formats and orders imports.",
      };
      return createRepairReport({
        command: `repair ${kind}`,
        kind,
        target,
        repairActions: [repairAction(kind, command.command, command.reason, true)],
        nextActions: [{ command: `akan doctor --strict --format json`, reason: "Re-run doctor after lint repair." }],
        commands: [await execute(command)],
      });
    }

    if (!app || !module) {
      return createRepairReport({
        command: `repair ${kind}`,
        kind,
        target: app,
        diagnostics: [!app ? targetMissing("app") : targetMissing("module")],
      });
    }
    if (!(await isWorkspaceTarget(workspace, app)) || !isWorkflowModuleName(module)) {
      const unknown = isWorkflowModuleName(module) ? targetUnknown("app", app) : targetUnknown("module", module);
      return createRepairReport({ command: `repair ${kind}`, kind, diagnostics: [unknown] });
    }

    const doctor = await AkanContextAnalyzer.doctor(workspace, { strict: true });
    const diagnostics = doctor.diagnostics.filter((diagnostic) => {
      if (kind === "dictionary")
        return diagnostic.code === "dictionary-label-missing" && diagnostic.path?.includes(module);
      return (
        (diagnostic.code === "module-shape-invalid" || diagnostic.code === "module-abstract-missing") &&
        diagnostic.path?.includes(module)
      );
    });
    const action =
      kind === "dictionary"
        ? {
            command: `akan add-field --app ${app} --module ${module} --field <field> --type <type> --format json`,
            reason: "Run a source-aware primitive if this repair is needed.",
          }
        : {
            command: "akan guideline show moduleOverview",
            reason:
              "Read what each missing file holds and write it by hand; create-module refuses a module that is there.",
          };
    return createRepairReport({
      command: `repair ${kind}`,
      kind,
      target: `${app}:${module}`,
      diagnostics:
        diagnostics.length > 0
          ? diagnostics
          : [
              {
                severity: "warning",
                code: `repair-${kind}-no-automatic-change`,
                message: `No safe automatic ${kind} repair was applied for ${app}:${module}.`,
              },
            ],
      repairActions: [repairAction(kind, action.command, action.reason, false)],
      nextActions: [
        action,
        { command: "akan doctor --strict --format json", reason: "Re-run doctor after manual or primitive repair." },
      ],
      commands: [],
    });
  }

  async #lintReport(workspace: Workspace, reformat: boolean): Promise<RepairReport> {
    const { changes, leftovers, manual, unformatted, formatted } = await LintMigration.run(workspace.workspaceRoot, {
      reformat,
    });
    const hooks = await GitHooks.wire(workspace.workspaceRoot);
    if (hooks.mode)
      changes.push({ path: GitHooks.hook, action: "modify", reason: "made executable, which git requires to run it" });
    if (hooks.config)
      changes.push({
        path: ".git/config",
        action: "modify",
        reason: `core.hooksPath is ${GitHooks.dir}, so git runs the commit hook there`,
      });
    const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`;
    return createRepairReport({
      command: "repair lint",
      kind: "lint",
      changedFiles: changes,
      diagnostics: [
        ...manual.map((message) => ({ severity: "warning" as const, code: "repair-lint-by-hand", message })),
        ...leftovers.map((leftover) => ({
          severity: "warning" as const,
          code: "repair-lint-comment-left",
          message: leftoverMessage(leftover),
        })),
      ],
      repairActions: formatted
        ? [repairAction("lint", FmtMigration.bulkFormat, `Wrote ${files(formatted)} in bun fmt's layout.`, true)]
        : [],
      commands: formatted
        ? [
            {
              command: FmtMigration.bulkFormat,
              reason: `Wrote ${files(formatted)} in bun fmt's layout.`,
              status: "passed",
              exitCode: 0,
            },
          ]
        : [],
      nextActions: [
        ...(changes.some(({ path: file }) => file === "package.json")
          ? [{ command: "bun install", reason: "Take @biomejs/biome out of node_modules and the lockfile." }]
          : []),
        ...(unformatted
          ? [
              {
                command: FmtMigration.bulkFormat,
                reason: `${files(unformatted)} ${unformatted === 1 ? "is" : "are"} not in bun fmt's layout yet: format once and commit the result on its own (or run \`akan repair lint --reformat\`).`,
              },
            ]
          : []),
        { command: "akan lint-all", reason: "Format and lint the workspace with the moved setup." },
        ...(changes.some(({ path: file, action }) => action === "remove" && FmtConfig.biomeFiles.includes(file))
          ? [{ command: "akan agent install", reason: "The agent guide of the older release still names Biome." }]
          : []),
      ],
    });
  }
}
