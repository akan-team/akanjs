import { type ChildProcess, type SpawnOptions, spawn } from "node:child_process";
import { Logger } from "akanjs/common";
import chalk from "chalk";
import { CommandExecutionError } from "./commandExecutionError";

interface ProcessEcho {
  logs: string[];
  echo: boolean;
}

export class ProcessRun {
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
    const record = (data: Buffer) => {
      logs.push(data.toString());
      if (echo) Logger.raw(chalk.dim(data.toString()));
    };
    proc.stdout?.on("data", (data: Buffer) => {
      stdout += data.toString();
      record(data);
    });
    proc.stderr?.on("data", (data: Buffer) => {
      stderr += data.toString();
      record(data);
    });
    return new Promise((resolve, reject) => {
      proc.on("error", (cause) =>
        reject(new CommandExecutionError({ ...target, code: null, signal: null, stdout, stderr, cause })),
      );
      proc.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
        if (code !== 0 || signal) reject(new CommandExecutionError({ ...target, code, signal, stdout, stderr }));
        else resolve(stdout);
      });
    });
  }
}
