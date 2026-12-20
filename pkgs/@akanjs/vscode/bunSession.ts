import * as vscode from "vscode";
import { type BunError, BunRuntime } from "./bunRuntime";

export class BunSession {
  readonly log: vscode.OutputChannel;
  readonly #runtime = new BunRuntime();
  readonly #warned = new Set<string>();

  constructor(log: vscode.OutputChannel) {
    this.log = log;
  }

  //? `bun fmt` loads the workspace's Tailwind plugins and `bun lint` its oxlint.config.ts, so both wait for trust.
  isEnabled(feature: "format" | "lint") {
    return (
      vscode.workspace.isTrusted && vscode.workspace.getConfiguration("akan").get<boolean>(`${feature}.enabled`, true)
    );
  }

  rootOf(uri: vscode.Uri) {
    return uri.scheme === "file" ? vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath : undefined;
  }

  async bunOf(root: string) {
    const configured = vscode.workspace.getConfiguration("akan", vscode.Uri.file(root)).get<string>("bunPath", "");
    const found = await this.#runtime.resolve({ root, configured: configured.trim() || undefined });
    if (found.ok) return found.path;
    const key = `${found.path}@${found.version}`;
    if (this.#warned.has(key)) return null;
    this.#warned.add(key);
    const message =
      found.path === null
        ? vscode.l10n.t(
            "Akan formatting and lint need Bun {0} or later, and no bun was found. Install Bun or set akan.bunPath.",
            BunRuntime.minimum,
          )
        : found.version === null
          ? vscode.l10n.t(
              "Akan formatting and lint need Bun {0} or later, and {1} did not answer with a version. Check akan.bunPath.",
              BunRuntime.minimum,
              found.path,
            )
          : vscode.l10n.t(
              "Akan formatting and lint need Bun {0} or later, and {1} is Bun {2}. Run bun upgrade or set akan.bunPath.",
              BunRuntime.minimum,
              found.path,
              found.version,
            );
    this.log.appendLine(`[akan] ${message}`);
    const open = vscode.l10n.t("Open Settings");
    void vscode.window.showWarningMessage(message, open).then((picked) => {
      if (picked === open) void vscode.commands.executeCommand("workbench.action.openSettings", "akan.bunPath");
    });
    return null;
  }

  report(tool: string, where: string, { message, line, column }: BunError) {
    const at = line === undefined ? where : `${where}:${line}:${column ?? 1}`;
    this.log.appendLine(`[akan] ${tool} ${at}: ${message}`);
  }

  failed(tool: string, error: unknown) {
    this.log.appendLine(`[akan] ${tool}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
