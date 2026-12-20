import path from "node:path";
import * as vscode from "vscode";
import type { BunSession } from "./bunSession";
import { type LintFinding, LintReport } from "./lintReport";

const diagnosticOf = ({ severity, message, help, rule, url, start, end }: LintFinding) => {
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(start.line, start.character, end.line, end.character),
    help ? `${message}\n${help}` : message,
    severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.source = "bun lint";
  if (rule) diagnostic.code = url ? { value: rule, target: vscode.Uri.parse(url) } : rule;
  return diagnostic;
};

export class LintDiagnostics implements vscode.Disposable {
  static readonly #languages = new Set(["typescript", "typescriptreact"]);
  static readonly #delayMs = 300;
  readonly #session: BunSession;
  readonly #problems = vscode.languages.createDiagnosticCollection("akan-lint");
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #runs = new Map<string, AbortController>();
  readonly #disposables: vscode.Disposable[];
  #queue: Promise<void> = Promise.resolve();

  constructor(session: BunSession) {
    this.#session = session;
    const sources = vscode.workspace.createFileSystemWatcher("**/*.{ts,tsx}", true);
    this.#disposables = [
      this.#problems,
      sources,
      sources.onDidDelete((uri) => this.#forget(uri)),
      sources.onDidChange((uri) => this.#reloaded(uri)),
      vscode.workspace.onDidOpenTextDocument((document) => this.#schedule(document)),
      vscode.workspace.onDidSaveTextDocument((document) => this.#schedule(document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.#forget(document.uri)),
      vscode.workspace.onDidDeleteFiles((event) => {
        for (const uri of event.files) this.#forget(uri);
      }),
      vscode.workspace.onDidRenameFiles((event) => {
        for (const { oldUri } of event.files) this.#forget(oldUri);
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.#restart()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.#restart()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("akan.lint") || event.affectsConfiguration("akan.bunPath")) this.#restart();
      }),
    ];
    this.#restart();
  }

  dispose() {
    this.#stop();
    for (const disposable of this.#disposables) disposable.dispose();
  }

  #stop() {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    for (const run of this.#runs.values()) run.abort();
    this.#timers.clear();
    this.#runs.clear();
    this.#problems.clear();
  }

  #restart() {
    this.#stop();
    for (const document of vscode.workspace.textDocuments) this.#schedule(document);
  }

  //? A deleted or renamed folder arrives as one uri, so everything under it goes with it.
  #forget(uri: vscode.Uri) {
    const [exact, under] = [uri.toString(), `${uri.toString()}/`];
    const keys = new Set([...this.#timers.keys(), ...this.#runs.keys()]);
    this.#problems.forEach((entry) => {
      keys.add(entry.toString());
    });
    for (const key of keys) {
      if (key !== exact && !key.startsWith(under)) continue;
      clearTimeout(this.#timers.get(key));
      this.#timers.delete(key);
      this.#runs.get(key)?.abort();
      this.#runs.delete(key);
      this.#problems.delete(vscode.Uri.parse(key));
    }
  }

  //? A checkout or a CLI fix rewrites the file under an open document without a save.
  #reloaded(uri: vscode.Uri) {
    const key = uri.toString();
    const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === key);
    if (open && !open.isDirty) this.#schedule(open);
  }

  #schedule(document: vscode.TextDocument) {
    if (!LintDiagnostics.#languages.has(document.languageId) || !this.#session.isEnabled("lint")) return;
    const root = this.#session.rootOf(document.uri);
    if (!root || !LintReport.accepts(root, document.uri.fsPath)) return;
    const key = document.uri.toString();
    clearTimeout(this.#timers.get(key));
    this.#timers.set(
      key,
      setTimeout(() => {
        this.#timers.delete(key);
        this.#start(document.uri, root);
      }, LintDiagnostics.#delayMs),
    );
  }

  //? One `bun lint` process at a time: a restored window opens many documents at once.
  #start(uri: vscode.Uri, root: string) {
    const key = uri.toString();
    this.#runs.get(key)?.abort();
    const abort = new AbortController();
    this.#runs.set(key, abort);
    const isCurrent = () => this.#runs.get(key) === abort;
    this.#queue = this.#queue.then(async () => {
      if (!isCurrent()) return;
      try {
        const diagnostics = await this.#lint(uri, root, abort.signal);
        if (isCurrent() && diagnostics) this.#problems.set(uri, diagnostics);
      } catch (error) {
        if (isCurrent()) this.#session.failed("bun lint", error);
      }
      if (isCurrent()) this.#runs.delete(key);
    });
  }

  async #lint(uri: vscode.Uri, root: string, signal: AbortSignal) {
    const bun = await this.#session.bunOf(root);
    const outcome = bun && (await LintReport.run({ bun, root, fileName: uri.fsPath, signal }));
    if (!outcome) return null;
    if ("findings" in outcome) return outcome.findings.map(diagnosticOf);
    this.#session.report("bun lint", path.relative(root, uri.fsPath), { message: outcome.error });
    return [];
  }
}
