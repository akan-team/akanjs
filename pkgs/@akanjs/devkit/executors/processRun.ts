import { type ChildProcess, spawn, type SpawnOptions } from "node:child_process";
import { Logger } from "akanjs/common";
import chalk from "chalk";
import { CommandExecutionError } from "./commandExecutionError";

interface ProcessEcho {
  logs: string[];
  echo: boolean;
}

export class ProcessRun {
  static readonly #drainMs = 2_000;

  static spawn(command: string, args: string[], cwd: string, options: SpawnOptions, echo: ProcessEcho) {
    const target = { command, args, cwd: options.cwd?.toString() ?? cwd };
    return ProcessRun.#settle(spawn(command, args, { cwd, ...options }), target, echo);
  }

  static #settle(
    proc: ChildProcess,
    target: { command: string; args: string[]; cwd: string },
    { logs, echo }: ProcessEcho,
  ): Promise<string> {
    let stdout = "";
    let stderr = "";
    const record = (text: string) => {
      logs.push(text);
      if (echo) Logger.raw(chalk.dim(text));
    };
    //? Decoded by the stream: a character cut by the end of a chunk would come out broken on both sides.
    proc.stdout?.setEncoding("utf8").on("data", (text: string) => {
      stdout += text;
      record(text);
    });
    proc.stderr?.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
      record(text);
    });
    //? `close` waits for the output to end, which a process the command left behind may hold open for good.
    let drain: NodeJS.Timeout | undefined;
    proc.on("exit", () => {
      drain = setTimeout(() => {
        proc.stdout?.destroy();
        proc.stderr?.destroy();
      }, ProcessRun.#drainMs);
    });
    return new Promise((resolve, reject) => {
      proc.on("error", (cause) =>
        reject(new CommandExecutionError({ ...target, code: null, signal: null, stdout, stderr, cause })),
      );
      proc.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
        clearTimeout(drain);
        if (code !== 0 || signal) reject(new CommandExecutionError({ ...target, code, signal, stdout, stderr }));
        else resolve(stdout);
      });
    });
  }
}
