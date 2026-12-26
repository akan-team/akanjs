import { SelfExec } from "../selfExec";

type Env = Record<string, string | undefined>;

//? Bun sends this many `fetch` calls at once and queues the rest without a word. It reads the number from the env (or
//? the .env) a process starts with: set in a running one it changes nothing, so none here assigns it for itself.
/** @internal */
export class FetchCap {
  static readonly key = "BUN_CONFIG_MAX_HTTP_REQUESTS";
  //? The most Bun takes: past it, as with a value it cannot read, it falls back to its own 256.
  static readonly most = 65_535;
  static readonly #bunDefault = 256;

  /** What this process runs with. */
  static held(env: Env = process.env): number {
    const cap = Number(env[FetchCap.key]?.trim() || Number.NaN);
    return Number.isInteger(cap) && cap >= 1 && cap <= FetchCap.most ? cap : FetchCap.#bunDefault;
  }

  /** For the env of a process this one starts: the number an operator set, else the most. */
  static handed(env: Env = process.env): { [FetchCap.key]: string } {
    return { [FetchCap.key]: env[FetchCap.key] || String(FetchCap.most) };
  }

  //? The same process begins again, pid, folder and output kept, where the system can do that; Windows cannot. A
  //? process with a parent on an IPC channel is left as it is: the channel would not outlive the change.
  static restartWith(cap: string, proc: NodeJS.Process = process): void {
    const [script, ...args] = proc.argv.slice(1);
    if (!script || proc.send || !proc.execve || proc.platform === "win32") return;
    try {
      proc.execve(proc.execPath, SelfExec.command(script, ...args), { ...proc.env, [FetchCap.key]: cap });
    } catch {
      // It goes on with Bun's own number, which a gateway warns about.
    }
  }
}
