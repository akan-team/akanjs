export type CodeProcessStream = "stdout" | "stderr";

export interface CodeProcessOptions {
  cwd: string;
  env: Record<string, string | undefined>;
  onData: (chunk: Buffer, stream: CodeProcessStream) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface CodeProcessResult {
  /** 128 + the signal number when a signal ended it. */
  exitCode: number;
  timedOut: boolean;
  aborted: boolean;
}

export class CodeProcessGroup {
  static readonly killGraceMs = 1_500;
  //? A descendant that left the group (setsid, a daemon) holds the pipes open past the child's exit; reading stops
  //? once they are this quiet, or this long after a kill however much it still writes.
  static readonly streamGraceMs = 250;
  static readonly #posix = process.platform !== "win32";
  static readonly #live = new Set<Bun.Subprocess>();
  static #exitHooked: boolean = false;

  static async run(argv: string[], options: CodeProcessOptions): Promise<CodeProcessResult> {
    const proc = Bun.spawn(argv, {
      cwd: options.cwd,
      env: options.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      //? POSIX only: Windows has no process group to signal, and there it would open a console of its own.
      detached: CodeProcessGroup.#posix,
    });
    CodeProcessGroup.#track(proc);
    let stopped: "timeout" | "abort" | undefined;
    let exited = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = (reason: "timeout" | "abort") => {
      if (stopped) return;
      stopped = reason;
      CodeProcessGroup.#signal(proc, exited ? "SIGKILL" : "SIGTERM");
      if (!exited)
        killTimer = setTimeout(() => CodeProcessGroup.#signal(proc, "SIGKILL"), CodeProcessGroup.killGraceMs);
    };
    const onAbort = () => stop("abort");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
    const timer =
      options.timeoutMs && options.timeoutMs > 0 ? setTimeout(() => stop("timeout"), options.timeoutMs) : undefined;
    const quiet = Promise.withResolvers<void>();
    let idle: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      clearTimeout(idle);
      idle = setTimeout(quiet.resolve, CodeProcessGroup.streamGraceMs);
    };
    const readers = [proc.stdout.getReader(), proc.stderr.getReader()];
    const drained = Promise.all(
      readers.map(async (reader, idx) => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            options.onData(Buffer.from(value), idx ? "stderr" : "stdout");
            if (exited && !stopped) wait();
          }
        } catch {}
      }),
    );
    try {
      const exitCode = await proc.exited;
      exited = true;
      clearTimeout(timer);
      if (stopped) CodeProcessGroup.#signal(proc, "SIGKILL");
      wait();
      await Promise.race([drained, quiet.promise]);
      return { exitCode, timedOut: stopped === "timeout", aborted: stopped === "abort" };
    } finally {
      for (const pending of [timer, killTimer, idle]) clearTimeout(pending);
      for (const reader of readers) reader.cancel().catch(() => undefined);
      options.signal?.removeEventListener("abort", onAbort);
      CodeProcessGroup.#live.delete(proc);
    }
  }

  static #signal(proc: Bun.Subprocess, signal: NodeJS.Signals) {
    try {
      if (CodeProcessGroup.#posix) process.kill(-proc.pid, signal);
      else proc.kill(signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {}
    }
  }

  static killAll(options: { exiting?: boolean } = {}) {
    for (const live of CodeProcessGroup.#live) {
      if (options.exiting) {
        CodeProcessGroup.#signal(live, "SIGKILL");
        continue;
      }
      CodeProcessGroup.#signal(live, "SIGTERM");
      setTimeout(() => CodeProcessGroup.#signal(live, "SIGKILL"), CodeProcessGroup.killGraceMs).unref();
    }
  }

  static #track(proc: Bun.Subprocess) {
    CodeProcessGroup.#live.add(proc);
    if (CodeProcessGroup.#exitHooked) return;
    CodeProcessGroup.#exitHooked = true;
    //? Out of this process's group, a Ctrl-C at the terminal no longer reaches them, so they end with it here.
    process.once("exit", () => CodeProcessGroup.killAll({ exiting: true }));
    if (!CodeProcessGroup.#posix) return;
    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      const onSignal = () => {
        CodeProcessGroup.killAll({ exiting: true });
        if (process.listenerCount(name) > 1) return;
        process.off(name, onSignal);
        process.kill(process.pid, name);
      };
      process.on(name, onSignal);
    }
  }
}
