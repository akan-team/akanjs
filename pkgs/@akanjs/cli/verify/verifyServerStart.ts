import { existsSync } from "node:fs";
import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import type { StartProblem } from "akanjs/server";
import { VerifyAppProbe } from "./verifyAppProbe";

/** Loads an app's server in a process of its own and asks what its start would refuse, without starting it. */
export class VerifyServerStart {
  static readonly timeoutMs = 60_000;

  static async check(app: App, { timeoutMs = VerifyServerStart.timeoutMs } = {}): Promise<VerifyDiagnostic[]> {
    if (!(await app.exists("server.ts"))) return [];
    const root = app.workspace.workspaceRoot;
    const libs = await app.workspace.getLibs();
    return (await VerifyServerStart.#problems(app, timeoutMs)).map(({ message, source, isWarning }) => ({
      step: "server",
      file: source ? VerifyServerStart.#fileOf(root, app.name, libs, source) : `apps/${app.name}/server.ts`,
      line: 0,
      col: 0,
      code: isWarning ? "akan.server.long-index" : "akan.server.start",
      severity: isWarning ? "warning" : "error",
      message: isWarning ? message : `The server of ${app.name} would not start: ${message}`,
    }));
  }

  static async #problems(app: App, timeoutMs: number): Promise<StartProblem[]> {
    const code = `
try {
  const { server } = await import(${JSON.stringify(`${app.cwdPath}/server.ts`)});
  report(await server.startProblems());
} catch (error) {
  report([{ message: error instanceof Error ? error.message : String(error) }]);
}
`;
    const outcome = await VerifyAppProbe.run<StartProblem[]>(app, code, { loading: "server.ts", timeoutMs });
    return "report" in outcome ? outcome.report : [{ message: outcome.failure }];
  }

  static #fileOf(root: string, app: string, libs: string[], { refName, layer }: NonNullable<StartProblem["source"]>) {
    const owners = [`apps/${app}`, ...libs.map((lib) => `libs/${lib}`)];
    const files = owners.flatMap((owner) =>
      [refName, `_${refName}`].map((folder) => `${owner}/lib/${folder}/${refName}.${layer}.ts`),
    );
    return files.find((file) => existsSync(path.join(root, file))) ?? `apps/${app}/server.ts`;
  }
}
