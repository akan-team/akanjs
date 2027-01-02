import { CliError } from "./cliError";

export interface BoundedChildOptions {
  /** What the message calls the command: `bun lint`. */
  name: string;
  cwd: string;
  env?: Record<string, string | undefined>;
  limitMs?: number;
}

export interface BoundedChildResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signalCode: Bun.Subprocess["signalCode"];
}

//* Runs a command to its end and gives what it printed. One that never exits is stopped with a message naming it, and
//* one that exited is not waited for again: a process it left behind may hold its output open for good.
export class BoundedChild {
  static readonly limitVariable = "AKAN_CHECK_LIMIT_MINUTES";
  static readonly #defaultLimitMinutes = 15;
  static readonly #drainMs = 2_000;
  //? `setTimeout` fires at once past it, which would stop the command as it starts.
  static readonly #maxTimerMs = 2 ** 31 - 1;

  static async run(
    command: string[],
    { name, cwd, env, limitMs = BoundedChild.#limitMs() }: BoundedChildOptions,
  ): Promise<BoundedChildResult> {
    const child = Bun.spawn(command, { cwd, ...(env ? { env } : {}), stdout: "pipe", stderr: "pipe" });
    const kill = () => child.kill("SIGKILL");
    let stopped = false;
    const timer = setTimeout(() => {
      stopped = true;
      kill();
    }, limitMs);
    process.on("exit", kill);
    const stdout = BoundedChild.#collect(child.stdout);
    const stderr = BoundedChild.#collect(child.stderr);
    await child.exited.finally(() => {
      clearTimeout(timer);
      process.off("exit", kill);
    });
    if (stopped) {
      const minutes = Number((limitMs / 60_000).toFixed(1));
      throw new CliError(
        "failed",
        `${name} was still running after ${minutes} minute${minutes === 1 ? "" : "s"}, so it was stopped and nothing it did counts. Run the command again; if this project needs longer, set ${BoundedChild.limitVariable}.`,
      );
    }
    const held = Promise.withResolvers<void>();
    const drain = setTimeout(held.resolve, BoundedChild.#drainMs);
    await Promise.race([Promise.all([stdout.ended, stderr.ended]), held.promise]);
    clearTimeout(drain);
    return { stdout: stdout.end(), stderr: stderr.end(), exitCode: child.exitCode, signalCode: child.signalCode };
  }

  static #limitMs() {
    const minutes = Number(process.env[BoundedChild.limitVariable]);
    return Math.min((minutes > 0 ? minutes : BoundedChild.#defaultLimitMinutes) * 60_000, BoundedChild.#maxTimerMs);
  }

  static #collect(stream: ReadableStream<Uint8Array>) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const ended = (async () => {
      for (let part = await reader.read(); !part.done; part = await reader.read())
        text += decoder.decode(part.value, { stream: true });
    })().catch(() => undefined);
    return {
      ended,
      end: () => {
        void reader.cancel().catch(() => undefined);
        return text + decoder.decode();
      },
    };
  }
}
