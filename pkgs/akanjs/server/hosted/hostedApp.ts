import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "akanjs/common";
import type { AkanIpcMessage } from "akanjs/service";
import { AppWorker } from "../appWorker";
import { GatewayConfig } from "../gateway/gatewayConfig";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { SelfExec } from "../selfExec";
import { HostedAppError } from "./hostedAppError";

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

export class HostedApp {
  static readonly idleMs = 300_000;
  static readonly startTimeoutMs = 15_000;
  static readonly busyRecheckMs = 5_000;
  static readonly pongWaitMs = 2_000;
  static readonly minRetryMs = 1_000;
  static readonly maxRetryMs = 30_000;
  static readonly validName = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

  readonly name: string;
  readonly #mount: string;
  readonly #spec: HostedAppSpec;
  readonly #runtimeDir: string;
  readonly #logger: Logger;
  readonly #idleMs: number;
  readonly #pongs = new Map<string, (holds: number | null) => void>();
  #child: Child | null = null;
  #socketPath: string | null = null;
  #starting: Promise<void> | null = null;
  #stopping: Promise<void> | null = null;
  #ready: ((message: Extract<AkanIpcMessage, { type: "ready" }>) => void) | null = null;
  #open = 0;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #retryMs = HostedApp.minRetryMs;
  #retryAt = 0;
  #closed = false;

  constructor(name: string, mount: string, spec: HostedAppSpec, runtimeDir: string, logger: Logger) {
    this.name = name;
    this.#mount = mount;
    this.#spec = spec;
    this.#runtimeDir = runtimeDir;
    this.#logger = logger;
    this.#idleMs = spec.idleMs ?? HostedApp.idleMs;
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

  async enter(): Promise<HostedAppLease> {
    for (;;) {
      if (this.#closed)
        throw new HostedAppError(
          "hostedAppStopped",
          `The hosted app "${this.name}" takes no request: its host stopped.`,
        );
      if (this.#stopping) await this.#stopping;
      else if (this.#socketPath) return this.#lease(this.#socketPath);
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
    await this.#starting?.catch(() => undefined);
    await this.#halt(killAfterMs);
  }

  #lease(socketPath: string): HostedAppLease {
    this.#open += 1;
    this.#disarmIdle();
    let released = false;
    return {
      socketPath,
      release: () => {
        if (released) return;
        released = true;
        this.#open -= 1;
        if (!this.#open) this.#armIdle(this.#idleMs);
      },
    };
  }

  #armIdle(ms: number) {
    this.#disarmIdle();
    if (!this.#idleMs || !this.#child || this.#closed) return;
    this.#idleTimer = setTimeout(() => void this.#idle(), ms);
  }

  #disarmIdle() {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }

  async #idle() {
    this.#idleTimer = null;
    const child = this.#child;
    if (!child || this.#open || this.#stopping) return;
    const holds = await this.#holdsOf(child);
    if (this.#child !== child || this.#open || this.#stopping) return;
    //? No answer is a busy event loop, not an idle one: the app is asked again rather than stopped mid-work.
    if (holds !== 0) {
      this.#armIdle(Math.min(this.#idleMs, HostedApp.busyRecheckMs));
      return;
    }
    this.#logger.verbose(`Hosted app "${this.name}" was idle for ${this.#idleMs}ms; stopping it`);
    await this.#halt();
  }

  async #holdsOf(child: Child): Promise<number | null> {
    const nonce = Bun.randomUUIDv7();
    const answered = new Promise<number | null>((resolve) => {
      this.#pongs.set(nonce, resolve);
    });
    const timer = setTimeout(() => this.#pongs.get(nonce)?.(null), HostedApp.pongWaitMs);
    try {
      child.send({ type: "health.ping", nonce, sentAt: Date.now() } satisfies AkanIpcMessage);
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
    const entry = this.#entry();
    //? Named by the mount, hashed to stay inside Windows' 107-byte socket path: two paths may host one app name.
    const mountId = new Bun.CryptoHasher("sha256").update(this.#mount).digest("hex").slice(0, 10);
    const socketPath = await UnixSocketPath.prepare(this.#runtimeDir, `akan-hosted-${mountId}.sock`);
    await rm(socketPath, { force: true });
    const startedAt = performance.now();
    const child = this.#spawn(entry, socketPath);
    try {
      const { upstream } = await this.#untilReady(child);
      if (upstream?.type !== "unix")
        throw new HostedAppError(
          "hostedAppStartFailed",
          `The hosted app "${this.name}" started without listening on the socket it was given (${socketPath}).`,
        );
      this.#retryMs = HostedApp.minRetryMs;
      this.#child = child;
      this.#socketPath = upstream.socketPath;
      this.#logger.verbose(
        `Hosted app "${this.name}" started in ${(performance.now() - startedAt).toFixed(0)}ms (pid ${child.pid})`,
      );
      this.#armIdle(this.#idleMs);
    } catch (error) {
      child.kill("SIGKILL");
      this.#retryAt = Date.now() + this.#retryMs;
      this.#retryMs = Math.min(this.#retryMs * 2, HostedApp.maxRetryMs);
      throw error;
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
      env: SelfExec.env({ ...base, ...this.#spec.env, AKAN_CHILD_SOCKET: socketPath }),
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
    else if (message.type === "health.pong") this.#pongs.get(message.nonce)?.(message.holds ?? 0);
    else if (message.type === "error") this.#logger.error(`Hosted app "${this.name}": ${message.message}`);
  }

  #exited(child: Child, exitCode: number | null) {
    if (this.#child !== child) return;
    this.#child = null;
    this.#socketPath = null;
    this.#disarmIdle();
    for (const answer of this.#pongs.values()) answer(null);
    if (!this.#stopping)
      this.#logger.warn(
        `Hosted app "${this.name}" exited ${exitCode ?? "on a signal"}; the next request starts it again`,
      );
  }

  #halt(killAfterMs = GatewayConfig.childShutdownWaitMs()): Promise<void> {
    if (this.#stopping) return this.#stopping;
    const child = this.#child;
    if (!child) return Promise.resolve();
    this.#socketPath = null;
    this.#disarmIdle();
    const stopping = (async () => {
      try {
        child.send({ type: "shutdown" } satisfies AkanIpcMessage);
      } catch {
        child.kill("SIGTERM");
      }
      const force = setTimeout(() => child.kill("SIGKILL"), killAfterMs);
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
