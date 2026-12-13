import path from "node:path";
import * as vscode from "vscode";
import { AkanCli } from "./akanCli";
import { type AkanSession, isRecord } from "./akanSession";
import { StudioView } from "./studioView";
import type { VerifyCommand } from "./verifyCommand";

interface WorkflowInputSpec {
  type: string;
  required?: boolean;
  description: string;
  allowedValues?: string[];
}

interface WorkflowDiagnostic {
  severity: "warning" | "error";
  message: string;
}

interface WorkflowPlan {
  diagnostics: WorkflowDiagnostic[];
  predictedChanges: { target: string; action: string }[];
}

interface WorkflowApplyReport {
  status: "passed" | "failed";
  changedFiles: { path: string }[];
  diagnostics: WorkflowDiagnostic[];
}

const writingActions = new Set(["create", "modify"]);

const errorsOf = (diagnostics: WorkflowDiagnostic[]) =>
  diagnostics.filter((diagnostic) => diagnostic.severity === "error").map((diagnostic) => diagnostic.message);

export class WorkflowCommand {
  readonly #session: AkanSession;
  readonly #verify: VerifyCommand;
  #isRunning = false;

  constructor(session: AkanSession, verify: VerifyCommand) {
    this.#session = session;
    this.#verify = verify;
  }

  async run(name?: string, given: Record<string, string> = {}, root?: string): Promise<boolean> {
    if (this.#isRunning) {
      void vscode.window.showInformationMessage(vscode.l10n.t("Another Akan workflow is still running."));
      return false;
    }
    this.#isRunning = true;
    try {
      return await this.#runOnce(name, given, root);
    } finally {
      this.#isRunning = false;
    }
  }

  async #askInput(cli: AkanCli, name: string, spec: WorkflowInputSpec, preset: string | null) {
    const optional = !spec.required;
    if (name === "app" || spec.allowedValues || spec.type === "boolean") {
      const choices =
        name === "app"
          ? AkanCli.systemsOf(cli.root).sort((a, b) => Number(b === preset) - Number(a === preset))
          : (spec.allowedValues ?? ["true", "false"]);
      const picked = await vscode.window.showQuickPick(choices, { title: name, placeHolder: spec.description });
      if (picked === undefined) return undefined;
      return spec.type === "boolean" ? picked === "true" : picked;
    }
    return await vscode.window.showInputBox({
      title: name,
      prompt: spec.description,
      value: preset ?? "",
      ignoreFocusOut: true,
      validateInput: (value) => (optional || value.trim() ? null : vscode.l10n.t("{0} is required", name)),
    });
  }

  async #askInputs(
    cli: AkanCli,
    specs: Record<string, WorkflowInputSpec>,
    given: Record<string, string>,
  ): Promise<Record<string, string | boolean> | null> {
    const active = vscode.window.activeTextEditor?.document.uri;
    const place = active ? AkanCli.placeOf(cli.root, active.fsPath) : { system: null, module: null };
    const presets: Partial<Record<string, string | null>> = { app: place.system, module: place.module };
    const entries = StudioView.inputsToAsk(specs, given);
    const optional = entries.filter(([, spec]) => !spec.required);
    const values: Record<string, string | boolean> = { ...given };
    for (const [name, spec] of entries.filter(([, spec]) => spec.required)) {
      const value = await this.#askInput(cli, name, spec, presets[name] ?? null);
      if (value === undefined) return null;
      values[name] = typeof value === "string" ? value.trim() : value;
    }
    if (!optional.length) return values;
    const picked = await vscode.window.showQuickPick(
      optional.map(([name, spec]) => ({ label: name, detail: spec.description })),
      {
        canPickMany: true,
        title: vscode.l10n.t("Optional inputs"),
        placeHolder: vscode.l10n.t("Pick any to set, or press Enter"),
      },
    );
    if (!picked) return null;
    for (const { label } of picked) {
      const spec = specs[label];
      if (!spec) continue;
      const value = await this.#askInput(cli, label, spec, presets[label] ?? null);
      if (value === undefined) return null;
      values[label] = typeof value === "string" ? value.trim() : value;
    }
    return values;
  }

  async #runOnce(name: string | undefined, given: Record<string, string>, root?: string) {
    const cli = await this.#session.cliOf(root);
    if (!cli) return false;
    let workflow = name;
    if (!workflow) {
      const listed = this.#session.reportOf(
        await this.#session.run(cli, vscode.l10n.t("Reading workflows"), ["workflow", "list", "--format", "json"]),
        "workflow list",
      );
      const workflows = Array.isArray(listed?.workflows)
        ? (listed.workflows as { name: string; description: string }[])
        : [];
      workflow = (
        await vscode.window.showQuickPick(
          workflows.map((entry) => ({ label: entry.name, detail: entry.description })),
          { title: vscode.l10n.t("Run an Akan workflow") },
        )
      )?.label;
    }
    if (!workflow) return false;
    const spec = this.#session.reportOf(
      await this.#session.run(cli, vscode.l10n.t("Reading {0}", workflow), [
        "workflow",
        "explain",
        workflow,
        "--format",
        "json",
      ]),
      "workflow explain",
    );
    if (!spec || !isRecord(spec.inputs)) return false;
    const inputs = await this.#askInputs(cli, spec.inputs as Record<string, WorkflowInputSpec>, given);
    if (!inputs) return false;

    const planPath = path.join(".akan", "workflows", "plans", `editor-${workflow}.json`);
    const planArgs = ["workflow", "plan", workflow, ...AkanCli.argsOf(inputs), "--format", "json", "--out", planPath];
    const planned = this.#session.reportOf(
      await this.#session.run(cli, vscode.l10n.t("Planning {0}", workflow), planArgs),
      "workflow plan",
    );
    if (!planned) return false;
    const plan = planned as unknown as WorkflowPlan;
    const planErrors = errorsOf(plan.diagnostics);
    if (planErrors.length) {
      void vscode.window.showErrorMessage(planErrors.join(" "));
      return false;
    }
    const writes = plan.predictedChanges.filter((change) => writingActions.has(change.action));
    const applyLabel = vscode.l10n.t("Apply");
    const inputLine = Object.entries(inputs)
      .map(([input, value]) => `${input}=${String(value)}`)
      .join(" ");
    const confirmed = await vscode.window.showInformationMessage(
      vscode.l10n.t("Apply {0}?", workflow),
      { modal: true, detail: [inputLine, ...writes.map((change) => `${change.action} ${change.target}`)].join("\n") },
      applyLabel,
    );
    if (confirmed !== applyLabel) return false;

    const applied = this.#session.reportOf(
      await this.#session.run(cli, vscode.l10n.t("Applying {0}", workflow), [
        "workflow",
        "apply",
        planPath,
        "--format",
        "json",
      ]),
      "workflow apply",
    );
    if (!applied) return false;
    const report = applied as unknown as WorkflowApplyReport;
    for (const file of report.changedFiles) this.#session.log.appendLine(`[akan] ${workflow}: ${file.path}`);
    if (report.status !== "passed") {
      void vscode.window.showErrorMessage(
        errorsOf(report.diagnostics).join(" ") || vscode.l10n.t("{0} failed.", workflow),
      );
      return false;
    }
    const verifyLabel = vscode.l10n.t("Verify");
    void vscode.window
      .showInformationMessage(
        vscode.l10n.t(
          "{0} changed {1} files. Verify syncs the generated files and checks them.",
          workflow,
          report.changedFiles.length,
        ),
        verifyLabel,
      )
      .then((picked) => {
        if (picked === verifyLabel)
          void this.#verify.run(typeof inputs.app === "string" ? inputs.app : undefined, cli.root);
      });
    return true;
  }
}
