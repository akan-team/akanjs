import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "akanjs/common";
import type { AkanIpcMessage } from "akanjs/service";
import { HostContext } from "../../signal/hostContext";
import { AppWorker } from "../appWorker";
import { GatewayConfig } from "../gateway/gatewayConfig";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { SelfExec } from "../selfExec";
import { HostedAppError } from "./hostedAppError";
import { HostedAppWake } from "./hostedAppWake";

export interface HostedAppSpec {
  dir: string;
  /** The file to start, from `dir`: `main.js`, or `main.ts` where there is none. */
  entry?: string;
  /** Added to the few variables a process needs to start (PATH, HOME, …): the host's own env stays out of it. */
  env?: { [key: string]: string | undefined };
  /** How long the app stays up with no request or socket open: 5 minutes, and `0` never stops it. */
  idleMs?: number;
  /** How long a request waits for the app to start: 15 seconds. */
  startTimeoutMs?: number;
}

export interface HostedAppLease {
  socketPath: string;
  release: () => void;
}

type Child = Bun.Subprocess<"ignore", "pipe", "pipe">;

interface IdleState {
  holds: number;
  //* `undefined` from an app that is stopping: it no longer knows all of its work, so what it said before stands.
  wakeAt: number | null | undefined;
}

export class HostedApp {
  static readonly idleMs = 300_000;
  static readonly startTimeoutMs = 15_000;
  static readonly busyRecheckMs = 5_000;
  static readonly pongWaitMs = 2_000;
  static readonly minRetryMs = 1_000;
  static readonly maxRetryMs = 30_000;
  //? Lowercase only: a name is a key here and a folder to many `apps` functions, and one of the two ignores case.
  static readonly validName = /^[a-z0-9][a-z0-9_-]{0,31}$/;
  static readonly idLength = 20;
  static readonly validTenant = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  static readonly minSleepMs = 3_000;

  readonly name: string;
  //? Security: only this host and the process it starts hold it, so a `HostContext` the app reads came from `admit`.
  readonly token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  readonly #spec: HostedAppSpec;
  readonly #runtimeDir: string;
  readonly #logger: Logger;
  readonly #idleMs: number;
  readonly #mountId: string;
  readonly #wake: HostedAppWake;
  readonly #pongs = new Map<string, (state: IdleState | null) => void>();
  #child: Child | null = null;
  #booting: Child | null = null;
  #socketPath: string | null = null;
  #starting: Promise<void> | null = null;
  #stopping: Promise<void> | null = null;
  #ready: ((message: Extract<AkanIpcMessage, { type: "ready" }>) => void) | null = null;
  #open = 0;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #retryMs = HostedApp.minRetryMs;
  #retryAt = 0;
  #closed = false;
  #idleDueAt = 0;

  constructor(
    name: string,
    mount: string,
    spec: HostedAppSpec,
    runtimeDir: string,
    logger: Logger,
    tenant: string | null = null,
  ) {
    this.name = tenant ? `${name}@${tenant}` : name;
    this.#spec = spec;
    this.#runtimeDir = runtimeDir;
    this.#logger = logger;
    const idleMs = spec.idleMs ?? HostedApp.idleMs;
    this.#idleMs = Number.isFinite(idleMs) && idleMs > 0 ? idleMs : 0;
    //? Hashed to stay inside Windows' 107-byte socket path: two paths, or two tenants, may host one app name.
    //? Security: 80 bits, as a tenant may pick its own name and two names with one id would share a socket.
    const instance = tenant ? `${mount}@${tenant}` : mount;
    this.#mountId = new Bun.CryptoHasher("sha256").update(instance).digest("hex").slice(0, HostedApp.idLength);
    this.#wake = new HostedAppWake(
      {
        name: this.name,
        mount,
        tenant,
        filePath: path.join(runtimeDir, `akan-hosted-${this.#mountId}.wake`),
        start: async (lingerMs) => (await this.enter(lingerMs)).release,
        ask: async () => await this.#wakeTimeNow(),
        retryInMs: () => Math.max(this.#retryAt - Date.now(), HostedApp.minRetryMs),
      },
      logger,
    );
  }

  get running(): boolean {
    return this.#socketPath !== null;
  }

  get pid(): number | null {
    return this.#child?.pid ?? null;
  }

  get open(): number {
    return this.#open;
  }

  async enter(idleAfterMs = this.#idleMs): Promise<HostedAppLease> {
    for (;;) {
      if (this.#closed)
        throw new HostedAppError(
          "hostedAppStopped",
          `The hosted app "${this.name}" takes no request: its host stopped.`,
        );
      if (this.#stopping) await this.#stopping;
      else if (this.#socketPath) return this.#lease(this.#socketPath, idleAfterMs);
      else {
        this.#starting ??= this.#start().finally(() => {
          this.#starting = null;
        });
        await this.#starting;
      }
    }
  }

  async stop(killAfterMs?: number) {
    this.#closed = true;
    this.#wake.close();
    //? A start in progress would hold the stop for as long as the app takes to listen.
    this.#booting?.kill("SIGKILL");
    const since = Date.now();
    await this.#starting?.catch(() => undefined);
    const child = this.#child;
    //? Asked on the way down, so the host that starts next knows when this app has work without having run it. An
    //? app the same signal is already stopping answers nothing or "no work", so what it said while running stands.
    const known = this.#wake.at ?? this.#wake.known;
    const said = child ? (await this.#idleStateOf(child))?.wakeAt : undefined;
    const wakeAt = said === undefined ? known : said;
    await this.#halt(killAfterMs === undefined ? undefined : Math.max(killAfterMs - (Date.now() - since), 0));
    this.#wake.set(wakeAt);
    await this.#wake.saved;
  }

  restoreWake(wakeAt: number, startMs = 0) {
    if (!this.#child && !this.#starting) this.#wake.restore(wakeAt, startMs);
  }

  async #wakeTimeNow(): Promise<number | null | undefined> {
    const child = this.#child;
    if (!child || this.#stopping) return undefined;
    const state = await this.#idleStateOf(child);
    if (this.#child !== child || this.#stopping) return undefined;
    if (this.#open) this.#wake.refreshSoon(HostedAppWake.heldRefreshMs);
    return state?.wakeAt;
  }

  #lease(socketPath: string, idleAfterMs: number): HostedAppLease {
    this.#open += 1;
    this.#disarmIdle();
    this.#wake.refreshSoon(HostedAppWake.heldRefreshMs);
    let released = false;
    return {
      socketPath,
      release: () => {
        if (released) return;
        released = true;
        this.#open -= 1;
        this.#idleDueAt = Math.max(this.#idleDueAt, Date.now() + idleAfterMs);
        if (this.#open) return;
        this.#armIdle(this.#idleDueAt - Date.now());
        this.#wake.refreshSoon();
      },
    };
  }

  #armIdle(ms: number) {
    this.#disarmIdle();
    if (!this.#idleMs || !this.#child || this.#closed) return;
    const restMs = ms - HostedAppWake.maxTimerMs;
    this.#idleTimer = setTimeout(
      () => (restMs > 0 ? this.#armIdle(restMs) : void this.#idle()),
      Math.min(Math.max(ms, 0), HostedAppWake.maxTimerMs),
    );
  }

  #disarmIdle() {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }

  async #idle() {
    this.#idleTimer = null;
    const child = this.#child;
    if (!child || this.#open || this.#stopping) return;
    const state = await this.#idleStateOf(child);
    //? A timer armed meanwhile is a request that came and went during the ask: the app just served, so it stays.
    if (this.#child !== child || this.#open || this.#stopping || this.#idleTimer) return;
    if (state?.wakeAt !== undefined) this.#wake.learn(state.wakeAt);
    const recheckMs = Math.min(this.#idleMs, HostedApp.busyRecheckMs);
    //? No answer is a busy event loop, not an idle one: the app is asked again rather than stopped mid-work.
    if (state?.holds !== 0) {
      this.#armIdle(recheckMs);
      return;
    }
    const wakeAt = state.wakeAt === undefined ? this.#wake.known : state.wakeAt;
    const untilWake = wakeAt === null ? Number.POSITIVE_INFINITY : wakeAt - Date.now();
    //? Stopping costs a start before the job is due: an app whose next job is nearer than that stays up for it.
    if (untilWake < this.#wake.leadMs + HostedApp.minSleepMs) {
      this.#armIdle(Math.max(untilWake + HostedAppWake.graceMs, recheckMs));
      return;
    }
    this.#logger.verbose(`Hosted app "${this.name}" is idle; stopping it`);
    await this.#halt();
    this.#wake.rested(wakeAt);
  }

  async #idleStateOf(child: Child): Promise<IdleState | null> {
    const nonce = Bun.randomUUIDv7();
    const answered = new Promise<IdleState | null>((resolve) => {
      this.#pongs.set(nonce, resolve);
    });
    const timer = setTimeout(() => this.#pongs.get(nonce)?.(null), HostedApp.pongWaitMs);
    try {
      child.send({ type: "health.ping", nonce, sentAt: Date.now(), idle: true } satisfies AkanIpcMessage);
      return await answered;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      this.#pongs.delete(nonce);
    }
  }

  async #start() {
    const wait = this.#retryAt - Date.now();
    if (wait > 0)
      throw new HostedAppError(
        "hostedAppStartFailed",
        `The hosted app "${this.name}" failed to start and is tried again in ${Math.ceil(wait / 1000)}s.`,
      );
    let child: Child | null = null;
    try {
      const entry = this.#entry();
      const socketPath = await UnixSocketPath.prepare(this.#runtimeDir, `akan-hosted-${this.#mountId}.sock`);
      await rm(socketPath, { force: true });
      if (this.#closed)
        throw new HostedAppError("hostedAppStopped", `The hosted app "${this.name}" is not started: its host stopped.`);
      const startedAt = performance.now();
      child = this.#spawn(entry, socketPath);
      this.#booting = child;
      const { upstream } = await this.#untilReady(child);
      if (upstream?.type !== "unix")
        throw new HostedAppError(
          "hostedAppStartFailed",
          `The hosted app "${this.name}" started without listening on the socket it was given (${socketPath}).`,
        );
      this.#retryMs = HostedApp.minRetryMs;
      this.#child = child;
      this.#socketPath = socketPath;
      const startMs = performance.now() - startedAt;
      this.#wake.started(startMs);
      this.#logger.verbose(`Hosted app "${this.name}" started in ${startMs.toFixed(0)}ms (pid ${child.pid})`);
      this.#armIdle(this.#idleMs);
      this.#wake.refreshSoon(0);
    } catch (error) {
      child?.kill("SIGKILL");
      if (!this.#closed) {
        this.#retryAt = Date.now() + this.#retryMs;
        this.#retryMs = Math.min(this.#retryMs * 2, HostedApp.maxRetryMs);
        //? Security: the caller gets a fixed sentence, as the reason names folders and sockets of this machine.
        this.#logger.error(error instanceof Error ? error.message : String(error));
      }
      throw error;
    } finally {
      this.#booting = null;
    }
  }

  #entry(): string {
    const { dir, entry } = this.#spec;
    const found = (entry ? [entry] : ["main.js", "main.ts"]).map((file) => path.resolve(dir, file)).find(existsSync);
    if (found) return found;
    throw new HostedAppError(
      "hostedAppNotFound",
      `The hosted app "${this.name}" has no ${entry ?? "main.js"} in ${path.resolve(dir)}: point \`dir\` at the app's build (dist/apps/<app>).`,
    );
  }

  #spawn(entry: string, socketPath: string): Child {
    const base = Object.fromEntries(
      AppWorker.startEnv.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
    );
    //? A source run starts in a folder whose `.env` Bun would load into an app that was handed none of it.
    const [bun = process.execPath, ...rest] = SelfExec.command(entry);
    const child: Child = Bun.spawn([bun, ...(rest.includes("--no-env-file") ? [] : ["--no-env-file"]), ...rest], {
      cwd: path.resolve(this.#spec.dir),
      env: SelfExec.env({
        ...base,
        ...this.#spec.env,
        AKAN_CHILD_SOCKET: socketPath,
        [HostContext.tokenEnv]: this.token,
      }),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ipc: (message) => this.#handleMessage(message as AkanIpcMessage),
    });
    void this.#relay(child.stdout, "info");
    void this.#relay(child.stderr, "warn");
    void child.exited.then((exitCode) => this.#exited(child, child.signalCode ? null : exitCode));
    return child;
  }

  async #untilReady(child: Child): Promise<Extract<AkanIpcMessage, { type: "ready" }>> {
    const timeoutMs = this.#spec.startTimeoutMs ?? HostedApp.startTimeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        new Promise<Extract<AkanIpcMessage, { type: "ready" }>>((resolve) => {
          this.#ready = resolve;
        }),
        child.exited.then((exitCode) => {
          throw new HostedAppError(
            "hostedAppStartFailed",
            `The hosted app "${this.name}" exited ${child.signalCode ? `on ${child.signalCode}` : exitCode} before it listened; its output is in this server's log.`,
          );
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new HostedAppError(
                  "hostedAppStartFailed",
                  `The hosted app "${this.name}" did not listen within ${timeoutMs}ms.`,
                ),
              ),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      this.#ready = null;
    }
  }

  #handleMessage(message: AkanIpcMessage) {
    if (!message || typeof message !== "object") return;
    if (message.type === "ready") this.#ready?.(message);
    else if (message.type === "health.pong")
      this.#pongs.get(message.nonce)?.({ holds: message.holds ?? 0, wakeAt: message.wakeAt });
    else if (message.type === "error") this.#logger.error(`Hosted app "${this.name}": ${message.message}`);
  }

  #exited(child: Child, exitCode: number | null) {
    if (this.#child !== child) return;
    this.#child = null;
    this.#socketPath = null;
    this.#disarmIdle();
    for (const answer of this.#pongs.values()) answer(null);
    if (this.#stopping || this.#closed) return;
    this.#logger.warn(
      `Hosted app "${this.name}" exited ${exitCode ?? "on a signal"}; the next request starts it again`,
    );
    this.#wake.exited();
  }

  #halt(killAfterMs?: number): Promise<void> {
    const child = this.#child;
    if (this.#stopping) {
      //? An idle stop under way waits longer than a stopping host has left.
      if (child && killAfterMs !== undefined) {
        const force = setTimeout(() => child.kill("SIGKILL"), killAfterMs);
        void child.exited.then(() => clearTimeout(force));
      }
      return this.#stopping;
    }
    if (!child) return Promise.resolve();
    this.#socketPath = null;
    this.#disarmIdle();
    const stopping = (async () => {
      try {
        child.send({ type: "shutdown" } satisfies AkanIpcMessage);
      } catch {
        child.kill("SIGTERM");
      }
      const force = setTimeout(() => child.kill("SIGKILL"), killAfterMs ?? GatewayConfig.childShutdownWaitMs());
      await child.exited;
      clearTimeout(force);
    })().finally(() => {
      if (this.#stopping === stopping) this.#stopping = null;
    });
    this.#stopping = stopping;
    return stopping;
  }

  async #relay(stream: ReadableStream<Uint8Array>, level: "info" | "warn") {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      const lines = `${rest}${decoder.decode(chunk, { stream: true })}`.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) this.#logger[level](`[${this.name}] ${line}`);
    }
    if (rest.trim()) this.#logger[level](`[${this.name}] ${rest}`);
  }
}
