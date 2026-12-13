import * as vscode from "vscode";
import { AkanSession, isRecord } from "./akanSession";
import { ModuleCommand } from "./moduleCommand";
import { StudioCommand } from "./studioCommand";
import { VerifyCommand } from "./verifyCommand";
import { WorkflowCommand } from "./workflowCommand";

const textOf = (options: unknown, key: string) =>
  isRecord(options) && typeof options[key] === "string" ? options[key] : undefined;

export const registerCommands = (log: vscode.OutputChannel): vscode.Disposable[] => {
  const session = new AkanSession(log);
  const verify = new VerifyCommand(session);
  const workflow = new WorkflowCommand(session, verify);
  const module = new ModuleCommand(session);
  const studio = new StudioCommand(session, workflow, module);

  return [
    verify.problems,
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length) verify.problems.delete(event.document.uri);
    }),
    vscode.commands.registerCommand("akan.verify", () => verify.run()),
    vscode.commands.registerCommand("akan.runWorkflow", (name?: unknown) =>
      workflow.run(typeof name === "string" ? name : undefined),
    ),
    vscode.commands.registerCommand("akan.createModule", () => workflow.run("create-module")),
    vscode.commands.registerCommand("akan.addField", () => workflow.run("add-field")),
    vscode.commands.registerCommand("akan.openStudio", (options?: unknown) =>
      studio.open({
        app: textOf(options, "app"),
        module: isRecord(options) && options.module === null ? null : textOf(options, "module"),
      }),
    ),
    vscode.commands.registerCommand("akan.openModule", (options?: unknown) => {
      const [app, name] = [textOf(options, "app"), textOf(options, "module")];
      return module.open(app !== undefined && name !== undefined ? { app, module: name } : undefined);
    }),
    vscode.commands.registerCommand("akan.openChangeMap", (options?: unknown) =>
      studio.open({ app: textOf(options, "app"), view: "changes" }),
    ),
  ];
};
