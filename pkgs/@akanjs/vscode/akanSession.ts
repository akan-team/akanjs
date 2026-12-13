import path from "node:path";
import * as vscode from "vscode";
import { AkanCli, type AkanRun } from "./akanCli";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export class AkanSession {
  readonly log: vscode.OutputChannel;

  constructor(log: vscode.OutputChannel) {
    this.log = log;
  }

  async folderOf() {
    const active = vscode.window.activeTextEditor?.document.uri;
    const folder = active ? vscode.workspace.getWorkspaceFolder(active) : undefined;
    if (folder) return folder;
    const folders = vscode.workspace.workspaceFolders ?? [];
    return folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  }

  async cliOf(root?: string) {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t("Akan commands run the workspace's CLI, so they need a trusted workspace."),
      );
      return null;
    }
    const folderPath = root ?? (await this.folderOf())?.uri.fsPath;
    if (!folderPath) return null;
    const cli = AkanCli.of(folderPath);
    if (!cli)
      void vscode.window.showErrorMessage(
        vscode.l10n.t("{0} has no akan CLI. Install @akanjs/cli.", path.basename(folderPath)),
      );
    return cli;
  }

  run(cli: AkanCli, title: string, args: string[]) {
    return vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title, cancellable: true },
      async (_progress, token): Promise<AkanRun | null> => {
        const abort = new AbortController();
        const cancel = token.onCancellationRequested(() => abort.abort());
        this.log.appendLine(`[akan] ${cli.root}: ${[...cli.command, ...args].join(" ")}`);
        try {
          const result = await cli.run(args, abort.signal);
          if (result.stderr.trim()) this.log.appendLine(result.stderr.trimEnd());
          return result;
        } catch (error) {
          if (!abort.signal.aborted) {
            this.log.appendLine(`[akan] ${error instanceof Error ? error.message : String(error)}`);
            void vscode.window.showErrorMessage(vscode.l10n.t("Could not run bun. Is it on the PATH?"));
          }
          return null;
        } finally {
          cancel.dispose();
        }
      },
    );
  }

  reportOf(result: AkanRun | null, command: string) {
    if (!result) return null;
    const report = AkanCli.jsonOf(result.stdout);
    const failure = AkanCli.failureOf(report);
    if (failure) {
      this.log.appendLine(`[akan] ${command} ${failure.code}: ${failure.error}`);
      void vscode.window.showErrorMessage(vscode.l10n.t("akan {0} failed: {1}", command, failure.error));
      return null;
    }
    if (isRecord(report)) return report;
    this.log.appendLine(result.stdout.trimEnd());
    this.log.show(true);
    void vscode.window.showErrorMessage(vscode.l10n.t("akan {0} printed no report. See the Akan.js output.", command));
    return null;
  }
}
