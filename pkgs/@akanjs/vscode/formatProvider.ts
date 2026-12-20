import path from "node:path";
import * as vscode from "vscode";
import type { BunSession } from "./bunSession";
import { FmtDocument } from "./fmtDocument";

export class FormatProvider implements vscode.DocumentFormattingEditProvider, vscode.Disposable {
  static readonly #languages = ["typescript", "typescriptreact", "json", "jsonc"];
  static readonly #statusMs = 5000;
  readonly #session: BunSession;
  readonly #disposables: vscode.Disposable[];
  #registration: vscode.Disposable | undefined;

  constructor(session: BunSession) {
    this.#session = session;
    const config = vscode.workspace.createFileSystemWatcher(`**/${FmtDocument.configFile}`);
    this.#disposables = [
      config,
      config.onDidCreate(() => this.#register()),
      config.onDidChange(() => this.#register()),
      config.onDidDelete(() => this.#register()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.#register()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.#register()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("akan.format")) this.#register();
      }),
    ];
    this.#register();
  }

  async provideDocumentFormattingEdits(
    document: vscode.TextDocument,
    _options: vscode.FormattingOptions,
    token: vscode.CancellationToken,
  ) {
    const root = this.#session.rootOf(document.uri);
    const fileName = document.uri.fsPath;
    if (!root || !this.#session.isEnabled("format") || !FmtDocument.accepts(root, fileName)) return [];
    const bun = await this.#session.bunOf(root);
    if (!bun || token.isCancellationRequested) return [];
    const text = document.getText();
    const abort = new AbortController();
    const cancel = token.onCancellationRequested(() => abort.abort());
    try {
      const outcome = await FmtDocument.run({ bun, root, fileName, text, signal: abort.signal });
      if (abort.signal.aborted) return [];
      if (outcome?.kind === "formatted") {
        const whole = new vscode.Range(document.positionAt(0), document.positionAt(text.length));
        return [vscode.TextEdit.replace(whole, outcome.text)];
      }
      if (outcome?.kind === "failed") {
        this.#session.report("bun fmt", path.relative(root, fileName), outcome);
        vscode.window.setStatusBarMessage(`bun fmt: ${outcome.message}`, FormatProvider.#statusMs);
      }
      return [];
    } catch (error) {
      if (!abort.signal.aborted) this.#session.failed("bun fmt", error);
      return [];
    } finally {
      cancel.dispose();
    }
  }

  dispose() {
    this.#registration?.dispose();
    for (const disposable of this.#disposables) disposable.dispose();
  }

  //? Registered per folder that holds a [fmt] table, so the editor never offers this formatter anywhere else.
  #register() {
    this.#registration?.dispose();
    this.#registration = undefined;
    if (!this.#session.isEnabled("format")) return;
    const selector = (vscode.workspace.workspaceFolders ?? [])
      .filter((folder) => folder.uri.scheme === "file" && FmtDocument.isConfigured(folder.uri.fsPath))
      .flatMap((folder) =>
        FormatProvider.#languages.map((language): vscode.DocumentFilter => ({
          scheme: "file",
          language,
          pattern: new vscode.RelativePattern(folder, "**"),
        })),
      );
    if (selector.length) this.#registration = vscode.languages.registerDocumentFormattingEditProvider(selector, this);
  }
}
