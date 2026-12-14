import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { stripAnsi } from "@akanjs/devkit/util/stripAnsi";
import { CodeProcessGroup, type CodeProcessOptions, type CodeProcessStream } from "../agent/CodeProcessGroup";
import { OsSandbox, type OsSandboxOptions } from "../agent/OsSandbox";

export interface AkanCliResult {
  command: string;
  ok: boolean;
  exitCode: number;
  output: string;
}

export interface AkanCliRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

// A subprocess: the akan runners print to inherited stdio and return nothing; it also isolates their crashes.
export class AkanCli {
  readonly #cwd: string;
  readonly #entry: string;
  readonly #sandbox: OsSandboxOptions | undefined;

  //? `verify` builds the app, which loads its akan.config.ts and whatever the model wrote into it: a sandboxed
  //? session runs it under the same sandbox as bash.
  constructor(cwd: string, sandbox?: OsSandboxOptions) {
    this.#cwd = cwd;
    this.#entry = AkanCli.#resolveEntry(cwd);
    this.#sandbox = sandbox;
  }

  async run(args: string[], { timeoutMs = 300_000, signal }: AkanCliRunOptions = {}): Promise<AkanCliResult> {
    const chunks: Record<CodeProcessStream, Buffer[]> = { stdout: [], stderr: [] };
    const argv = [process.execPath, this.#entry, ...args];
    //? A workspace .env's AKAN_PUBLIC_LOG_LEVEL=verbose reaches the child too, and buried its error under 90 lines.
    const setEnv = { FORCE_COLOR: "0", NO_COLOR: "1", AKAN_LOG_STDOUT_LEVEL: "warn" };
    const child: CodeProcessOptions = {
      cwd: this.#cwd,
      env: process.env,
      onData: (chunk, stream) => chunks[stream].push(chunk),
      timeoutMs,
      ...(signal ? { signal } : {}),
    };
    const { exitCode, timedOut } = this.#sandbox
      ? await OsSandbox.run(argv, this.#sandbox, child, setEnv)
      : await CodeProcessGroup.run(argv, { ...child, env: { ...process.env, ...setEnv } });
    const text = (stream: CodeProcessStream) => Buffer.concat(chunks[stream]).toString("utf8");
    // tsgo colours regardless of NO_COLOR, and escape sequences are tokens the model pays for and cannot read.
    const output = stripAnsi(`${text("stdout")}${text("stderr")}`).trim();
    const command = `akan ${args.join(" ")}`;
    const stopped = timedOut ? `\n${command} was stopped after ${timeoutMs / 1000}s.` : "";
    return { command, ok: exitCode === 0, exitCode, output: `${output}${stopped}`.trim() };
  }

  //? Bun.main is the akan that started this agent; a host embedding the engine is not one, so it gets the workspace's.
  static #resolveEntry(cwd: string) {
    const manifest = path.join(path.dirname(Bun.main), "package.json");
    if (
      existsSync(manifest) &&
      (JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }).name === "@akanjs/cli"
    )
      return Bun.main;
    try {
      return Bun.resolveSync("@akanjs/cli", cwd);
    } catch {
      return Bun.main;
    }
  }
}
