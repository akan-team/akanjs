import { SelfExec } from "../selfExec";
import { FetchCap } from "./fetchCap";
import { hasPosixSignals, treeKillCommand } from "./hostPlatform";

interface ReadyWait {
  timeoutMs: number;
  exited: (codeOrOnSignal: string) => Error;
  timedOut: () => Error;
}

interface StopOptions {
  ask?: () => void;
  killAfterMs: number;
  kill?: (proc: Bun.Subprocess) => void;
}

export class ChildProcess {
  static readonly startEnv = [
    "PATH",
    "Path",
    "HOME",
    "USERPROFILE",
    "SystemRoot",
    "TMPDIR",
    "TEMP",
    "TMP",
    "TZ",
    FetchCap.key,
    //? Whether a crashed Bun sends a report to Bun's service: a child is a Bun of its own.
    "BUN_ENABLE_CRASH_REPORTING",
  ];

  //? A source run starts in a folder whose `.env` Bun would load into a child that was handed none of it.
  static selfCommand(script: string, ...args: string[]): string[] {
    const [bun = process.execPath, ...rest] = SelfExec.command(script, ...args);
    return [bun, ...(rest.includes("--no-env-file") ? [] : ["--no-env-file"]), ...rest];
  }

  //? Not this executable: a compiled server is no Bun CLI, and its own flags (an inspector port) are not a child's.
  static pathBunCommand(...args: string[]): string[] {
    return ["bun", ...args];
  }

  static env(
    added: { [key: string]: string | undefined } = {},
    { inherit = false }: { inherit?: boolean } = {},
  ): NodeJS.ProcessEnv {
    const base = inherit
      ? process.env
      : Object.fromEntries(ChildProcess.startEnv.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])));
    return SelfExec.env({ ...base, ...added });
  }

  static async relayLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      const lines = `${rest}${decoder.decode(chunk, { stream: true })}`.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) onLine(line);
    }
    if (rest.trim()) onLine(rest);
  }

  static exitCodeOf(proc: Bun.Subprocess): number | null {
    return proc.signalCode ? null : proc.exitCode;
  }

  static async untilReady<Ready>(
    proc: Bun.Subprocess,
    ready: Promise<Ready>,
    { timeoutMs, exited, timedOut }: ReadyWait,
  ): Promise<Ready> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        ready,
        proc.exited.then((exitCode) => {
          throw exited(proc.signalCode ? `on ${proc.signalCode}` : String(exitCode));
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(timedOut()), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  static async stop(proc: Bun.Subprocess, { ask, killAfterMs, kill }: StopOptions): Promise<void> {
    try {
      if (ask) ask();
      else proc.kill("SIGTERM");
    } catch {
      proc.kill("SIGTERM");
    }
    const disarm = ChildProcess.killAfter(proc, killAfterMs, kill);
    await proc.exited.catch(() => undefined);
    disarm();
  }

  static killAfter(proc: Bun.Subprocess, ms: number, kill: StopOptions["kill"] = ChildProcess.forceKill): () => void {
    const timer = setTimeout(() => kill(proc), ms);
    timer.unref?.();
    const disarm = () => clearTimeout(timer);
    void proc.exited.then(disarm, disarm);
    return disarm;
  }

  static forceKill(proc: Bun.Subprocess, platform: NodeJS.Platform = process.platform): void {
    if (!hasPosixSignals(platform) && ChildProcess.#killTree(proc.pid)) return;
    proc.kill("SIGKILL");
  }

  //? Windows has no process groups: ending a process alone leaves what it started running and holding its pipes.
  static #killTree(pid: number): boolean {
    try {
      Bun.spawn(treeKillCommand(pid), { stdio: ["ignore", "ignore", "ignore"] });
      return true;
    } catch {
      return false;
    }
  }
}
