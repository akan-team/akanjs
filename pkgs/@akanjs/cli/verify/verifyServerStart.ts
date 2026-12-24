import { existsSync } from "node:fs";
import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import { CommandExecutionError } from "@akanjs/devkit/executors";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import type { StartProblem } from "akanjs/server";

/** Loads an app's server in a process of its own and asks what its start would refuse, without starting it. */
export class VerifyServerStart {
  static readonly timeoutMs = 60_000;
  static readonly #mark = "akan-start-problems:";

  static async check(app: App, { timeoutMs = VerifyServerStart.timeoutMs } = {}): Promise<VerifyDiagnostic[]> {
    if (!(await app.exists("server.ts"))) return [];
    const root = app.workspace.workspaceRoot;
    const libs = await app.workspace.getLibs();
    return (await VerifyServerStart.#problems(app, timeoutMs)).map(({ message, source }) => ({
      step: "server",
      file: source ? VerifyServerStart.#fileOf(root, app.name, libs, source) : `apps/${app.name}/server.ts`,
      line: 0,
      col: 0,
      code: "akan.server.start",
      severity: "error",
      message: `The server of ${app.name} would not start: ${message}`,
    }));
  }

  static async #problems(app: App, timeoutMs: number): Promise<StartProblem[]> {
    const code = `
const report = (problems) => process.stdout.write("\\n${VerifyServerStart.#mark}" + JSON.stringify(problems) + "\\n", () => process.exit(0));
try {
  const { server } = await import(${JSON.stringify(`${app.cwdPath}/server.ts`)});
  report(await server.startProblems());
} catch (error) {
  report([{ message: error instanceof Error ? error.message : String(error) }]);
}
`;
    const output = await VerifyServerStart.#run(app, code, timeoutMs);
    const line = output.split("\n").findLast((entry) => entry.startsWith(VerifyServerStart.#mark));
    if (!line) return [{ message: "loading server.ts ended the process before it could be read" }];
    return JSON.parse(line.slice(VerifyServerStart.#mark.length)) as StartProblem[];
  }

  static async #run(app: App, code: string, timeoutMs: number) {
    try {
      return await app.spawn("bun", ["-e", code], {
        cwd: app.workspace.workspaceRoot,
        env: app.getCommandEnv({ AKAN_COMMAND_TYPE: "script", ...(await app.getDatabaseModeEnv()) }),
        stdio: ["ignore", "pipe", "pipe"],
        timeout: timeoutMs,
      });
    } catch (error) {
      if (!(error instanceof CommandExecutionError)) throw error;
      const reason = error.signal
        ? `loading server.ts took over ${timeoutMs / 1000} seconds`
        : `loading server.ts failed: ${error.stderr.trim() || `exit code ${error.code ?? "unknown"}`}`;
      return `${VerifyServerStart.#mark}${JSON.stringify([{ message: reason }] satisfies StartProblem[])}`;
    }
  }

  static #fileOf(root: string, app: string, libs: string[], { refName, layer }: NonNullable<StartProblem["source"]>) {
    const owners = [`apps/${app}`, ...libs.map((lib) => `libs/${lib}`)];
    const files = owners.flatMap((owner) =>
      [refName, `_${refName}`].map((folder) => `${owner}/lib/${folder}/${refName}.${layer}.ts`),
    );
    return files.find((file) => existsSync(path.join(root, file))) ?? `apps/${app}/server.ts`;
  }
}
