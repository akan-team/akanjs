import * as vscode from "vscode";
import { BunSession } from "./bunSession";
import { registerCommands } from "./commands";
import { FormatProvider } from "./formatProvider";
import { LintDiagnostics } from "./lintDiagnostics";
import { registerProviders } from "./providers";
import { WorkspaceIndex } from "./workspaceIndex";

export const activate = async (context: vscode.ExtensionContext) => {
  const log = vscode.window.createOutputChannel("Akan.js");
  const workspace = new WorkspaceIndex(log);
  const bun = new BunSession(log);
  context.subscriptions.push(
    log,
    workspace,
    new FormatProvider(bun),
    new LintDiagnostics(bun),
    ...registerProviders(workspace),
    ...registerCommands(log),
    vscode.commands.registerCommand("akan.reindex", () => workspace.rebuild()),
  );
  await workspace.rebuild();
  return { workspace };
};

export const deactivate = () => undefined;
