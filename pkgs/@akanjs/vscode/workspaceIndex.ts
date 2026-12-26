import { readFileSync } from "node:fs";
import { type AkanIndex, WorkspaceIndexHost } from "@akanjs/language";
import ts from "typescript";
import * as vscode from "vscode";
import { type AkanCore, bundledCore, loadCore } from "./coreLoader";

export interface FolderIndex {
  root: string;
  folder: vscode.WorkspaceFolder;
  index: AkanIndex;
  source: string;
  watcher: vscode.Disposable;
}

const messageOf = (error: unknown) => (error instanceof Error ? (error.stack ?? error.message) : String(error));

export class WorkspaceIndex implements vscode.Disposable {
  #generation = 0;
  readonly #host: WorkspaceIndexHost<FolderIndex>;
  readonly #disposables: vscode.Disposable[] = [];
  readonly #log: vscode.OutputChannel;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;

  constructor(log: vscode.OutputChannel) {
    this.#log = log;
    this.#host = new WorkspaceIndexHost({
      readText: this.readText,
      list: async (root) =>
        (
          await vscode.workspace.findFiles(
            new vscode.RelativePattern(root, WorkspaceIndexHost.sourceGlob),
            WorkspaceIndexHost.excludeGlob,
          )
        ).map((uri) => uri.fsPath),
      onError: (fileName, error) => this.#log.appendLine(`[akan] ${fileName}: ${messageOf(error)}`),
    });
    this.#disposables.push(
      this.#changed,
      vscode.workspace.onDidChangeTextDocument((event) => this.#scheduleEdit(event.document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.#reloadFromDisk(document.uri)),
      vscode.workspace.onDidDeleteFiles(({ files }) => {
        for (const uri of files) this.#reloadFromDisk(uri);
      }),
      vscode.workspace.onDidRenameFiles(({ files }) => {
        for (const uri of files.flatMap(({ oldUri, newUri }) => [oldUri, newUri])) this.#reloadFromDisk(uri);
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.rebuild()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => void this.rebuild()),
    );
  }

  //? The innermost indexed folder answers, so a nested folder without its own apps/libs falls back to its parent.
  folderOf(uri: vscode.Uri) {
    return uri.scheme === "file" ? this.#host.entryOf(uri.fsPath) : undefined;
  }

  readText = (fileName: string) => {
    const target = vscode.Uri.file(fileName).toString();
    const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === target);
    if (open) return open.getText();
    try {
      return readFileSync(fileName, "utf8");
    } catch {
      return undefined;
    }
  };

  async rebuild() {
    const generation = ++this.#generation;
    const built: FolderIndex[] = [];
    const discard = () => {
      for (const entry of built) entry.watcher.dispose();
    };
    try {
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        const entry = await this.#indexFolder(folder, generation);
        if (entry) built.push(entry);
        if (generation !== this.#generation) return discard();
      }
    } catch (error) {
      discard();
      this.#log.appendLine(`[akan] indexing failed: ${messageOf(error)}`);
      return;
    }
    for (const entry of this.#host.entries) entry.watcher.dispose();
    this.#host.use(built);
    for (const document of vscode.workspace.textDocuments)
      if (document.isDirty && document.uri.scheme === "file")
        this.#host.update(document.uri.fsPath, document.getText());
    this.#changed.fire();
  }

  async #indexFolder(folder: vscode.WorkspaceFolder, generation: number) {
    const started = Date.now();
    const sources = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, WorkspaceIndexHost.sourceGlob),
    );
    const folders = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, WorkspaceIndexHost.folderGlob),
      false,
      true,
    );
    const watcher = vscode.Disposable.from(sources, folders);
    const touched = new Map<string, vscode.Uri>();
    let entry: FolderIndex | undefined;
    const onDisk = (uri: vscode.Uri) => {
      if (entry) this.#reloadFromDisk(uri, entry);
      else touched.set(uri.toString(), uri);
    };
    const inFolder = (uri: vscode.Uri) => {
      if (!WorkspaceIndexHost.isIndexed(folder.uri.fsPath, uri.fsPath)) onDisk(uri);
    };
    sources.onDidCreate(onDisk);
    sources.onDidChange(onDisk);
    sources.onDidDelete(onDisk);
    folders.onDidCreate(inFolder);
    folders.onDidDelete(inFolder);
    try {
      const files = await this.#host.sourcesOf(folder.uri.fsPath);
      if (!files.length || generation !== this.#generation) {
        watcher.dispose();
        return undefined;
      }
      const loaded = loadCore(folder.uri.fsPath, vscode.workspace.isTrusted);
      let filled = await this.#fill(loaded.core, folder, files, generation).catch((error: unknown) => ({ error }));
      let source = loaded.source;
      if (loaded.core !== bundledCore && filled && ("error" in filled || filled.failures.length)) {
        const reason = "error" in filled ? filled.error : filled.failures[0];
        this.#log.appendLine(`[akan] ${folder.name}: ${source} failed, using the bundled core: ${messageOf(reason)}`);
        source = "bundled";
        filled = await this.#fill(bundledCore, folder, files, generation);
      }
      if (filled && "error" in filled) throw filled.error;
      if (!filled) {
        watcher.dispose();
        return undefined;
      }
      const { index, failures } = filled;
      if (failures.length)
        this.#log.appendLine(`[akan] ${folder.name}: skipped ${failures.length} files: ${messageOf(failures[0])}`);
      entry = { root: folder.uri.fsPath, folder, index, source, watcher };
      for (const uri of touched.values()) this.#reloadFromDisk(uri, entry);
      this.#log.appendLine(
        `[akan] ${folder.name}: indexed ${index.fileCount} files in ${Date.now() - started}ms (core: ${source})`,
      );
      return entry;
    } catch (error) {
      watcher.dispose();
      throw error;
    }
  }

  async #fill(core: AkanCore, folder: vscode.WorkspaceFolder, files: string[], generation: number) {
    const index = new core.AkanIndex({ ts, root: folder.uri.fsPath });
    const filled = await this.#host.fill(index, files, () => generation === this.#generation);
    return filled && { index, failures: filled.failures };
  }

  #scheduleEdit(document: vscode.TextDocument) {
    if (document.uri.scheme !== "file" || !this.#host.indexedEntryOf(document.uri.fsPath)) return;
    this.#host.schedule(document.uri.fsPath, () => this.#changed.fire());
  }

  #reloadFromDisk(uri: vscode.Uri, owner?: FolderIndex) {
    const entry = uri.scheme === "file" ? (owner ?? this.#host.entryOf(uri.fsPath)) : undefined;
    if (!entry) return;
    const reloaded = this.#host.sourcesAt(uri.fsPath, entry).filter((fileName) => this.#reloadFile(fileName, entry));
    if (reloaded.length) this.#changed.fire();
  }

  #reloadFile(fileName: string, entry: FolderIndex) {
    const target = vscode.Uri.file(fileName).toString();
    const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === target);
    if (open?.isDirty) return false;
    let text: string | undefined;
    try {
      text = readFileSync(fileName, "utf8");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) return false;
      text = undefined;
    }
    return this.#host.update(fileName, text, entry);
  }

  dispose() {
    this.#generation++;
    this.#host.clear();
    for (const entry of this.#host.entries) entry.watcher.dispose();
    for (const disposable of this.#disposables) disposable.dispose();
  }
}
