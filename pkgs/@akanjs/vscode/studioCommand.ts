import * as vscode from "vscode";
import { AkanCli } from "./akanCli";
import { type AkanSession, isRecord } from "./akanSession";
import type { ModuleCommand } from "./moduleCommand";
import { StudioPanel } from "./studioPanel";
import { StudioView } from "./studioView";
import type { WorkflowCommand } from "./workflowCommand";

export interface StudioTarget {
  app?: string;
  module?: string | null;
  view?: "changes";
}

export class StudioCommand {
  readonly #session: AkanSession;
  readonly #workflow: WorkflowCommand;
  readonly #module: ModuleCommand;

  constructor(session: AkanSession, workflow: WorkflowCommand, module: ModuleCommand) {
    this.#session = session;
    this.#workflow = workflow;
    this.#module = module;
  }

  async open({ app: appName, module: moduleName, view }: StudioTarget = {}) {
    const cli = await this.#session.cliOf();
    if (!cli) return false;
    const active = vscode.window.activeTextEditor?.document.uri;
    const place = active ? AkanCli.placeOf(cli.root, active.fsPath) : { system: null, module: null };
    const apps = AkanCli.systemsOf(cli.root, ["apps"]);
    const app =
      appName ??
      (place.system && apps.includes(place.system)
        ? place.system
        : apps.length === 1
          ? apps[0]
          : await vscode.window.showQuickPick(apps, { title: vscode.l10n.t("Open Akan Studio for") }));
    if (!app) return false;
    const module =
      moduleName !== undefined ? moduleName : view === "changes" ? null : StudioView.moduleOf(place.module);
    const editor = vscode.env.uriScheme === "cursor" ? "cursor" : "vscode";
    const args = [
      "studio",
      app,
      "--editor",
      editor,
      "--format",
      "json",
      "--view",
      view ?? (module ? "signals" : "erd"),
    ];
    if (module) args.push("--module", module);
    const result = await this.#session.run(cli, vscode.l10n.t("Opening Akan Studio for {0}", app), args);
    if (!result) return false;
    const report = AkanCli.jsonOf(result.stdout);
    if (isRecord(report) && typeof report.url === "string")
      return await StudioPanel.show(cli.root, app, report.url, {
        runWorkflow: ({ workflow, inputs }) => this.#workflow.run(workflow, inputs, cli.root),
        openModule: (target, revealStudio) => this.#module.open({ ...target, root: cli.root }, revealStudio),
      });
    this.#session.log.appendLine(result.stdout.trimEnd());
    const reason =
      AkanCli.failureOf(report)?.error ??
      (result.stdout.trim().split("\n").at(-1) || vscode.l10n.t("akan studio failed."));
    if (!result.stdout.includes("No dev server answers")) {
      void vscode.window.showErrorMessage(reason);
      return false;
    }
    const start = vscode.l10n.t("Start {0}", app);
    if ((await vscode.window.showErrorMessage(reason, start)) !== start) return false;
    const terminal = vscode.window.createTerminal({ name: `akan start ${app}`, cwd: cli.root });
    terminal.sendText([...cli.command, "start", app].map(AkanCli.shellArgOf).join(" "));
    terminal.show();
    return false;
  }
}
