import type { App } from "@akanjs/devkit/command";
import { CommandExecutionError } from "@akanjs/devkit/executors";

interface VerifyAppProbeOptions {
  /** What the process loads, as a sentence names it. */
  loading: string;
  timeoutMs: number;
  bunArgs?: string[];
  env?: Record<string, string>;
}

/** Runs code over an app's own modules in a process of its own, and reads back what it hands to `report`. */
export class VerifyAppProbe {
  static readonly #mark = "akan-verify-report:";

  static async run<T>(
    app: App,
    code: string,
    { loading, timeoutMs, bunArgs = [], env = {} }: VerifyAppProbeOptions,
  ): Promise<{ report: T } | { failure: string }> {
    const mark = JSON.stringify(`\n${VerifyAppProbe.#mark}`);
    const report = `const report = (value) => process.stdout.write(${mark} + JSON.stringify(value) + "\\n", () => process.exit(0));`;
    try {
      const output = await app.spawn("bun", [...bunArgs, "-e", `${report}\n${code}`], {
        cwd: app.workspace.workspaceRoot,
        env: app.getCommandEnv({ AKAN_COMMAND_TYPE: "script", ...(await app.getDatabaseModeEnv()), ...env }),
        stdio: ["ignore", "pipe", "pipe"],
        timeout: timeoutMs,
      });
      const line = output.split("\n").findLast((entry) => entry.startsWith(VerifyAppProbe.#mark));
      if (!line) return { failure: `loading ${loading} ended the process before it could be read` };
      return { report: JSON.parse(line.slice(VerifyAppProbe.#mark.length)) as T };
    } catch (error) {
      if (!(error instanceof CommandExecutionError)) throw error;
      return {
        failure: error.signal
          ? `loading ${loading} took over ${timeoutMs / 1000} seconds`
          : `loading ${loading} failed: ${error.stderr.trim() || `exit code ${error.code ?? "unknown"}`}`,
      };
    }
  }
}
