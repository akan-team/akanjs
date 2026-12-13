import * as vscode from "vscode";
import { registerCommands } from "./commands";
import { IdeCompanion } from "./ideCompanion";
import { registerProviders } from "./providers";
import { WorkspaceIndex } from "./workspaceIndex";

export const activate = async (context: vscode.ExtensionContext) => {
  const log = vscode.window.createOutputChannel("Akan.js");
  const workspace = new WorkspaceIndex(log);
  const companion = new IdeCompanion();
  context.subscriptions.push(
    log,
    workspace,
    companion,
    ...registerProviders(workspace),
    ...registerCommands(log),
    vscode.commands.registerCommand("akan.reindex", () => workspace.rebuild()),
  );
  void companion.start().catch(() => undefined);
  await workspace.rebuild();
  return { workspace, companion };
};

export const deactivate = () => undefined;
