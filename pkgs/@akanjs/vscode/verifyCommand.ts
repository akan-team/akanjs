import path from "node:path";
import * as vscode from "vscode";
import { AkanCli, type VerifyResult } from "./akanCli";
import type { AkanSession } from "./akanSession";

export class VerifyCommand {
  readonly problems = vscode.languages.createDiagnosticCollection("akan");
  readonly #session: AkanSession;

  constructor(session: AkanSession) {
    this.#session = session;
  }

  async run(target?: string, root?: string) {
    const cli = await this.#session.cliOf(root);
    if (!cli) return;
    await vscode.workspace.saveAll(false);
    const active = vscode.window.activeTextEditor?.document.uri;
    const system = target ?? (active ? AkanCli.placeOf(cli.root, active.fsPath).system : null);
    const title = system ? vscode.l10n.t("akan verify {0}", system) : vscode.l10n.t("akan verify (changes)");
    const report = this.#session.reportOf(
      await this.#session.run(cli, title, ["verify", ...(system ? [system] : []), "--format", "json"]),
      "verify",
    );
    if (!report) return;
    const result = report as unknown as VerifyResult;
    this.problems.clear();
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const entry of result.diagnostics) {
      if (!entry.file) {
        this.#session.log.appendLine(`[akan] ${entry.step} ${entry.code}: ${entry.message}`);
        continue;
      }
      const position = new vscode.Position(Math.max(entry.line - 1, 0), Math.max(entry.col - 1, 0));
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(position, position),
        entry.fix ? `${entry.message}\n${entry.fix}` : entry.message,
        entry.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
      );
      diagnostic.source = `akan ${entry.step}`;
      diagnostic.code = entry.code;
      const fileName = path.join(cli.root, entry.file);
      byFile.set(fileName, [...(byFile.get(fileName) ?? []), diagnostic]);
    }
    for (const [fileName, diagnostics] of byFile) this.problems.set(vscode.Uri.file(fileName), diagnostics);
    const targets = result.targets.join(", ") || vscode.l10n.t("nothing changed");
    const errors = result.diagnostics.filter((entry) => entry.severity === "error").length;
    if (result.ok) {
      void vscode.window.showInformationMessage(vscode.l10n.t("verify ok · {0}", targets));
      return;
    }
    const show = vscode.l10n.t("Show Problems");
    const picked = await vscode.window.showWarningMessage(
      vscode.l10n.t("verify failed · {0} · {1} errors", targets, errors),
      show,
    );
    if (picked === show) await vscode.commands.executeCommand("workbench.actions.view.problems");
  }
}
