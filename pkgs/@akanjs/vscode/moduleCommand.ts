import path from "node:path";
import * as vscode from "vscode";
import type { AkanSession } from "./akanSession";
import { type ModuleFolder, ModuleLayout } from "./moduleLayout";

export interface ModuleTarget {
  root?: string;
  app: string;
  module: string;
}

export class ModuleCommand {
  readonly #session: AkanSession;
  #isOpening = false;

  constructor(session: AkanSession) {
    this.#session = session;
  }

  async open(target?: ModuleTarget, revealStudio?: (column: number) => void) {
    if (this.#isOpening) return false;
    this.#isOpening = true;
    try {
      return await this.#openOnce(target, revealStudio);
    } finally {
      this.#isOpening = false;
    }
  }

  async #pick(root: string) {
    const picked = await vscode.window.showQuickPick(
      ModuleLayout.modulesOf(root).map((folder) => ({
        label: folder.name,
        description: path.relative(root, folder.dir),
        folder,
      })),
      { title: vscode.l10n.t("Open which module side by side"), matchOnDescription: true },
    );
    return picked?.folder ?? null;
  }

  async #openOnce(target?: ModuleTarget, revealStudio?: (column: number) => void) {
    const root = target?.root ?? (await this.#session.folderOf())?.uri.fsPath;
    if (!root) return false;
    const active = vscode.window.activeTextEditor?.document.uri;
    const folder: ModuleFolder | null = target
      ? ModuleLayout.folderFor(root, target.app, target.module)
      : ((active && ModuleLayout.folderOf(root, active.fsPath)) ?? (await this.#pick(root)));
    if (!folder) {
      if (target)
        void vscode.window.showErrorMessage(vscode.l10n.t("No module {0} in {1}.", target.module, target.app));
      return false;
    }
    const files = ModuleLayout.filesIn(folder);
    if (!files.length) {
      void vscode.window.showErrorMessage(vscode.l10n.t("{0} has no module files to open.", folder.name));
      return false;
    }
    const grid = ModuleLayout.gridOf(files.length, { besideStudio: !!revealStudio });
    await vscode.commands.executeCommand("vscode.setEditorLayout", grid);
    for (const [idx, file] of files.entries())
      await vscode.window.showTextDocument(vscode.Uri.file(file), {
        viewColumn: idx + 1,
        preview: false,
        preserveFocus: idx > 0,
      });
    //? Moving Studio first would empty its old group, which VS Code closes, shifting every later column onto Studio.
    revealStudio?.(files.length + 1);
    return true;
  }
}
