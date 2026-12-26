// Running toolchain commands with readable failures.

import { AsyncLocalStorage } from "node:async_hooks";
import { basename, join } from "node:path";
import { pipeLines } from "./launch.ts";
import { CliError, dim, isTerminal, log, ToolError } from "./log.ts";

export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Print the command before running it. Default true. */
  echo?: boolean;
  /** Stream output to the terminal instead of capturing it (to the log sink inside an API call). */
  inherit?: boolean;
  /** The tool name on streamed lines. Default the command's file name. */
  tool?: string;
  /** Windows: the arguments reach the program as written, unquoted (a cmd.exe command line). */
  verbatim?: boolean;
  /** For execOrThrow: a better message for a failure this tool is known for, from its whole output. */
  explain?: (output: string) => string | null;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

const signals = new AsyncLocalStorage<AbortSignal>();

/** Runs `fn` with every command it starts killed when `signal` aborts (docs/api.md `signal`). */
export function withSignal<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return signal ? signals.run(signal, fn) : fn();
}

/** The abort signal of the API call this runs in, if any. */
export function currentSignal(): AbortSignal | undefined {
  return signals.getStore();
}

/** A command killed because the API call was cancelled. */
export class CancelledError extends CliError {
  constructor() {
    super("cancelled");
    this.name = "CancelledError";
  }
}

/** Throws CancelledError once the current API call was cancelled. */
export function throwIfCancelled(): void {
  if (signals.getStore()?.aborted) throw new CancelledError();
}

function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(cmd: string[]): string {
  return cmd.map(shellQuote).join(" ");
}

/** Runs a command and returns its output. Does not throw on a non-zero exit. */
export async function exec(cmd: string[], options: ExecOptions = {}): Promise<ExecResult> {
  throwIfCancelled();
  if (options.echo !== false) log.info(dim(`$ ${formatCommand(cmd)}`));
  const signal = signals.getStore();
  // Inside an API call there is no terminal: streamed output becomes tool lines of the caller's log.
  const stream = options.inherit && isTerminal() ? "inherit" : "pipe";
  // A process group of its own, killed whole: dash (Linux's /bin/sh) forks a `sh -c` command instead of
  // exec'ing it, so killing the shell alone leaves the command running and holding the output pipes.
  const windows = process.platform === "win32";
  const group = !!signal && !windows;
  const proc = Bun.spawn(cmd, {
    cwd: options.cwd,
    env: options.env ? { ...process.env, ...options.env } : process.env,
    stdin: "ignore",
    stdout: stream,
    stderr: stream,
    ...(group ? { detached: true } : {}),
    ...(windows && options.verbatim ? { windowsVerbatimArguments: true } : {}),
  });
  const killGroup = () => {
    try {
      //? Windows has no process groups: ending cmd.exe alone leaves its command running and holding the output pipes.
      if (windows) {
        const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
        Bun.spawn([taskkill, "/pid", String(proc.pid), "/t", "/f"], { stdio: ["ignore", "ignore", "ignore"] });
      } else process.kill(-proc.pid, "SIGTERM");
    } catch {
      // the group already exited
    }
  };
  if (signal) signal.addEventListener("abort", killGroup, { once: true });
  void proc.exited.finally(() => signal?.removeEventListener("abort", killGroup));
  let stdout = "";
  let stderr = "";
  if (options.inherit && stream === "pipe") {
    const tool = options.tool ?? basename(cmd[0] ?? "");
    await Promise.all([
      pipeLines(proc.stdout, (line) => log.tool(tool, line)),
      pipeLines(proc.stderr, (line) => log.tool(tool, line)),
    ]);
  } else if (stream === "pipe") {
    [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  }
  const code = await proc.exited;
  throwIfCancelled();
  return { code, stdout, stderr };
}

/** Runs a command and throws a ToolError with its output when it fails. */
export async function execOrThrow(cmd: string[], options: ExecOptions = {}): Promise<ExecResult> {
  const result = await exec(cmd, options);
  if (result.code !== 0) {
    const known = options.explain?.(result.stderr || result.stdout);
    if (known) throw new CliError(known);
    const tail = (result.stderr || result.stdout).trim().split("\n").slice(-30);
    const output = tail.join("\n");
    throw new ToolError(
      `command failed (exit ${result.code}): ${formatCommand(cmd)}${output ? `\n${output}` : ""}`,
      output ? tail : [],
    );
  }
  return result;
}
