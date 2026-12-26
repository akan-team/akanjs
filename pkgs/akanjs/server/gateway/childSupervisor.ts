import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";
import type { AkanChildRole, AkanIpcMessage } from "akanjs/service";
import { RestartSchedule } from "../../common/restartSchedule";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import type { BuilderMessage } from "../artifact";
import { ChildProcess } from "../lifecycle/childProcess";
import { hasPosixSignals } from "../lifecycle/hostPlatform";
import { UnixSocketPath, UnixSocketPathTooLongError } from "../lifecycle/unixSocketPath";
import { ChildOutputReader } from "../logging/childOutputReader";
import type { DevHostChannel } from "./devHostChannel";
import type { ChildState, GatewayChildren } from "./gatewayChildren";
import { GatewayConfig } from "./gatewayConfig";
import type { GatewayLogging } from "./gatewayLogging";
import type { GatewayRooms } from "./gatewayRooms";

type ChildMessageHandler = (
  idx: number,
  message: AkanIpcMessage | BuilderMessage,
  proc?: Bun.Subprocess<"ignore", "pipe", "pipe">,
) => void;

interface ChildSupervisorParts {
  config: GatewayConfig;
  children: GatewayChildren;
  rooms: GatewayRooms;
  logging: GatewayLogging;
  host: DevHostChannel;
  logger: Logger;
  onMessage: ChildMessageHandler;
}

interface RefusedDial {
  socketPath: string;
  /** No socket is left at that path. */
  isGone: boolean;
}

export class ChildSupervisor {
  static readonly #childRestartGraceMs = 5_000;
  //? Dials refused further apart than this are two busy moments, not one lost listener: a waiting call dials far closer.
  static readonly #refusalGapMs = 1_000;
  static slowStartMs = 60_000;

  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #rooms: GatewayRooms;
  readonly #logging: GatewayLogging;
  readonly #host: DevHostChannel;
  readonly #logger: Logger;
  readonly #onMessage: ChildMessageHandler;

  constructor({ config, children, rooms, logging, host, logger, onMessage }: ChildSupervisorParts) {
    this.#config = config;
    this.#children = children;
    this.#rooms = rooms;
    this.#logging = logging;
    this.#host = host;
    this.#logger = logger;
    this.#onMessage = onMessage;
  }

  async prepareRuntimeDir() {
    const { runtimeDir, childSocketDir, replica } = this.#config;
    try {
      await UnixSocketPath.prepare(runtimeDir, this.#config.childSocketName(replica.total - 1));
    } catch (error) {
      if (error instanceof UnixSocketPathTooLongError) {
        this.#logger.error(error.message);
        this.#host.reportBackendBuildStatus({ ok: false, message: error.message });
      }
      throw error;
    }
    await mkdir(runtimeDir, { recursive: true });
    //? Run-scoped socket names are never reused, so a dead run's stay behind. One that answers belongs to a gateway
    //? still serving from this folder, as an old release does until its successor is up.
    for (const dir of new Set([runtimeDir, childSocketDir])) {
      const entries = await readdir(dir).catch(() => []);
      await Promise.all(
        entries
          .filter((name) => /^akan-child-.*\.sock$/.test(name))
          .map((name) => path.join(dir, name))
          .map(async (socketPath) => {
            if (await UnixSocketPath.answers(socketPath)) return;
            await rm(socketPath, { force: true }).catch(() => undefined);
          }),
      );
    }
  }

  spawn(idx: number) {
    const role = this.#config.roleOf(idx);
    const upstream = this.#config.childUpstreamOf(idx, role);
    //? Windows drops an ipc message sent right before `process.exit`; exit from its send callback.
    const childCode = `import(${JSON.stringify(path.resolve(this.#config.serverPath))}).then((mod)=>{ const server = mod.server ?? mod.app; if (!server?.start) throw new Error("server.ts must export server or app with start()"); return server.start({ listen: process.env.SERVER_MODE !== "batch" }).then(()=>{ void mod.migrations?.tellPending?.(server); }); }).catch((error)=>{ const exit = () => process.exit(1); setTimeout(exit, 2000); if (!process.send) return exit(); process.send({ type: "error", message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined, pid: process.pid }, undefined, undefined, exit); });`;
    const proc: Bun.Subprocess<"ignore", "pipe", "pipe"> = Bun.spawn(ChildProcess.pathBunCommand("-e", childCode), {
      cwd: process.cwd(),
      env: {
        ...process.env,
        // PORT included: its loopback fetches (SSR, its RSC worker) come back through this gateway.
        ...this.#config.childEnv(idx, role),
        AKAN_CHILD_SOCKET: upstream.http.socketPath,
        AKAN_CHILD_WS_PORT: upstream.ws ? String(upstream.ws.port) : "",
        ...(this.#config.printChildStderr || Logger.isNdjson ? {} : { AKAN_CHILD_STDERR_HIDDEN: "1" }),
      },
      ipc: (message) => this.#onMessage(idx, message as AkanIpcMessage, proc),
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    const previous = this.#children.get(idx);
    this.#children.set(idx, {
      idx,
      role,
      proc,
      ready: false,
      status: "starting",
      metrics: {},
      //? Carried across respawns so a replica's failures add up; only a fired restart respawns, so it is never pending.
      restart: previous?.restart ?? new RestartSchedule(this.#config.childRestartPolicy),
      restartCount: previous?.restartCount ?? 0,
      restartPending: false,
      unansweredPings: 0,
      startedAtMono: performance.now(),
      slowStartWarnings: 0,
      lastExitCode: previous?.lastExitCode,
      lastRestartAt: previous?.lastRestartAt,
      lastRestartReason: previous?.lastRestartReason,
    });
    this.#children.invalidateFederation();
    const output = new ChildOutputReader({
      onLine: (line) => this.#logging.writeChildLine(idx, role, proc.pid, "stdout", line),
      onBlock: (lines) => this.#logging.writeChildStderrBlock(idx, role, proc.pid, lines),
    });
    void output.pipe(proc.stdout, "stdout");
    void output.pipe(proc.stderr, "stderr");
    proc.exited.then((code) => this.#handleChildExit(idx, proc, code));
  }

  #handleChildExit(idx: number, proc: Bun.Subprocess<"ignore", "pipe", "pipe">, code: number | null) {
    this.#host.dropChild(proc);
    const child = this.#children.get(idx);
    if (!child || child.proc !== proc) return;
    if (child.status === "crashed") return;
    child.status = "exited";
    child.lastExitCode = code;
    this.#children.invalidateFederation();
    this.#rooms.removeChildRooms(idx);
    if (this.#children.stopping) return;
    void this.scheduleRestart(child, proc, `exit:${code ?? "unknown"}`);
  }

  scheduleRestart(child: ChildState, proc: Bun.Subprocess<"ignore", "pipe", "pipe">, reason: string): void {
    if (this.#children.stopping) return;
    if (child.proc !== proc) return;
    //? The first reason stands: the exit that a restart asks for would replace it, and has a field of its own.
    if (child.restartPending || child.restart.pending) return;
    if (child.restart.exhausted && !child.ready) {
      this.#markChildCrashed(child, reason);
      return;
    }

    child.restartPending = true;
    child.ready = false;
    child.status = reason === "health-timeout" || reason === "upstream-open-failed" ? "unhealthy" : "exited";
    child.upstream = undefined;
    child.wsUpstream = undefined;
    this.#children.invalidateFederation();
    child.lastRestartReason = reason;
    child.lastRestartAt = Date.now();
    this.#rooms.removeChildRooms(child.idx);

    const delay = child.restart.next();
    child.restartCount += 1;
    this.#logger.error(
      `Child ${child.idx}/${child.role} failed (${reason}); restarting in ${delay}ms (attempt ${child.restart.attempts})`,
    );

    void this.#restartChildAfterDelay(child.idx, proc, reason, delay).catch((error) => {
      const current = this.#children.get(child.idx);
      if (!current || current.proc !== proc || this.#children.stopping) return;
      current.restartPending = false;
      this.#logger.error(
        `Failed to restart child ${child.idx}/${child.role}: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.scheduleRestart(current, proc, "restart-failed");
    });
  }

  async #restartChildAfterDelay(
    idx: number,
    proc: Bun.Subprocess<"ignore", "pipe", "pipe">,
    reason: string,
    delay: number,
  ) {
    const child = this.#children.get(idx);
    if (!child || child.proc !== proc || this.#children.stopping) return;
    await this.#stopChildForRestart(child, proc, reason);
    if (this.#children.stopping) return;
    const current = this.#children.get(idx);
    if (!current || current.proc !== proc) return;
    current.restart.arm(delay, () => {
      void this.#respawnChild(idx, proc).catch((error) => {
        const latest = this.#children.get(idx);
        if (!latest || latest.proc !== proc || this.#children.stopping) return;
        latest.restartPending = false;
        this.#logger.error(
          `Failed to respawn child ${idx}/${latest.role}: ${error instanceof Error ? error.message : String(error)}`,
        );
        this.scheduleRestart(latest, proc, "respawn-failed");
      });
    });
  }

  async #respawnChild(idx: number, proc: Bun.Subprocess<"ignore", "pipe", "pipe">) {
    if (this.#children.stopping) return;
    const current = this.#children.get(idx);
    if (!current || current.proc !== proc) return;
    await this.#removeChildSocket(idx, current.role);
    if (this.#children.stopping) return;
    current.restartPending = false;
    this.spawn(idx);
  }

  // Dev-only terminal state, cleared when the dev host replaces this gateway on the next server-side edit.
  #markChildCrashed(child: ChildState, reason: string) {
    // The child's `error` IPC and its exit event both funnel here; report only once.
    if (child.status === "crashed") return;
    child.ready = false;
    child.status = "crashed";
    child.restartPending = false;
    child.upstream = undefined;
    child.wsUpstream = undefined;
    child.lastRestartReason = reason;
    this.#children.invalidateFederation();
    this.#rooms.removeChildRooms(child.idx);
    const attempts = child.restart.attempts + 1;
    const detail = child.lastErrorMessage ?? reason;
    const message = `Backend replica ${child.idx}/${child.role} failed ${attempts} consecutive boots; waiting for a code change to retry: ${detail}`;
    this.#logger.error(`[child-crash-loop] ${message}`);
    this.#host.reportBackendBuildStatus({ ok: false, message });
  }

  async #stopChildForRestart(child: ChildState, proc: Bun.Subprocess<"ignore", "pipe", "pipe">, reason: string) {
    if (reason.startsWith("exit:") || proc.killed) return;
    //? Windows ends the process with `kill` below; elsewhere it is a SIGTERM, which leaves a stop under way its time.
    const killAt = hasPosixSignals() ? undefined : Date.now() + ChildSupervisor.#childRestartGraceMs;
    await ChildProcess.stop(proc, {
      ask: () => void this.#children.send(child, { type: "shutdown", signal: reason, killAt } satisfies AkanIpcMessage),
      killAfterMs: ChildSupervisor.#childRestartGraceMs,
      kill: () => {
        if (proc.killed) return;
        this.#logger.warn(
          `Child ${child.idx}/${child.role} did not stop in ${ChildSupervisor.#childRestartGraceMs}ms; killing`,
        );
        proc.kill();
      },
    });
  }

  async #removeChildSocket(idx: number, role: AkanChildRole) {
    const socketPath = this.#config.childUpstreamOf(idx, role).http.socketPath;
    try {
      await rm(socketPath, { force: true });
    } catch {
      // Best-effort cleanup for stale Unix sockets.
    }
  }

  markReady(idx: number, message: Extract<AkanIpcMessage, { type: "ready" }>) {
    const child = this.#children.get(idx);
    if (!child) return;
    child.ready = true;
    child.status = "ready";
    child.pid = message.pid;
    child.upstream = message.upstream;
    child.wsUpstream = message.wsUpstream;
    child.rscWorker = message.rscWorker;
    child.webPending = message.webPending === true;
    child.hostedPaths = message.hostedPaths;
    if (message.crossSite) CrossSiteGuard.configure(message.crossSite);
    child.lastPongAtMono = performance.now();
    child.unansweredPings = 0;
    //? A replica whose web surface then fails to mount has not booted, or a failing first build never reads as a loop.
    if (!child.webPending) child.restart.reset();
    // A child that (re)spawned after subscribers arrived has never heard the floor.
    const hub = this.#logging.hub;
    if (hub && hub.floor !== null) this.#children.send(child, { type: "log.level", minSev: hub.floor });
    child.restartPending = false;
    if (!child.webPending) child.lastErrorMessage = undefined;
    this.#children.invalidateFederation();
    // Batch children serve no HTTP/HMR traffic, so they must not gate frontend readiness.
    const trafficChildren = [...this.#children.values()].filter((item) => item.role !== "batch");
    //? The host replays builds and opens its HMR once this lands, which a replica still waiting on its artifact drops.
    const settled = (item: ChildState) => item.ready && !item.webPending;
    //? A gateway that lost its port stops only after its replicas exit, and one may boot in that wait.
    if (!this.#children.stopping && child.role !== "batch" && trafficChildren.every(settled)) {
      process.send?.({ type: "backend-ready", pid: process.pid } satisfies BuilderMessage);
    }
    if (!child.webPending && [...this.#children.values()].every((item) => item.ready)) {
      this.#logger.verbose(`All ${this.#children.size} child process(es) are ready`);
    }
  }

  markHealthy(idx: number, message: Extract<AkanIpcMessage, { type: "health.pong" }>) {
    const child = this.#children.get(idx);
    if (!child) return;
    //? A replica answers pings from its first moment on, long before it can serve.
    if (child.ready) child.status = "healthy";
    child.rscWorker = message.rscWorker;
    child.lastPongAtMono = performance.now();
    child.unansweredPings = 0;
    this.#children.invalidateFederation();
  }

  //? A dial is refused by a listener that is gone and by a full queue alike, and only the first needs a new process: a
  //? replica that answers pings while it takes no dial at all for this long has lost its listener. One that answers
  //? neither is `checkHealth`'s, and one that ended tells so itself.
  dialRefused(child: ChildState, proc: ChildState["proc"], { socketPath, isGone }: RefusedDial) {
    if (child.proc !== proc || !child.upstream) return;
    const nowMono = performance.now();
    const { refused } = child;
    child.refused =
      refused && nowMono - refused.lastMono < ChildSupervisor.#refusalGapMs
        ? { sinceMono: refused.sinceMono, lastMono: nowMono }
        : { sinceMono: nowMono, lastMono: nowMono };
    const { sinceMono } = child.refused;
    const isAlive = (child.lastPongAtMono ?? 0) > sinceMono;
    if (!isGone && !(isAlive && nowMono - sinceMono > this.#config.healthTimeoutMs / 2)) return;
    this.#logger.error(`Child ${child.idx}/${child.role} upstream is unreachable (${socketPath}); restarting`);
    this.scheduleRestart(child, proc, "upstream-open-failed");
  }

  dialAnswered(child: ChildState) {
    child.refused = undefined;
  }

  //? Counted in pings, not by the clock: a gateway that was itself stopped for a while finds the pongs still unread.
  checkHealth() {
    const allowedPings = Math.floor(this.#config.healthTimeoutMs / GatewayConfig.healthPingMs);
    for (const child of this.#children.values()) {
      if (this.#children.isUnavailable(child)) continue;
      this.#warnOfSlowStart(child);
      if (child.lastPongAtMono && child.unansweredPings >= allowedPings) {
        child.status = "unhealthy";
        this.#children.invalidateFederation();
        void this.scheduleRestart(child, child.proc, "health-timeout");
        continue;
      }
      const sent = this.#children.send(child, {
        type: "health.ping",
        nonce: crypto.randomUUID(),
        sentAt: Date.now(),
      } satisfies AkanIpcMessage);
      if (sent) child.unansweredPings += 1;
      else {
        child.status = "unhealthy";
        this.#children.invalidateFederation();
        void this.scheduleRestart(child, child.proc, "health-send-failed");
      }
    }
  }

  //? Told, never ended: a start may wait on a long migration, and only a person knows which one that is.
  #warnOfSlowStart(child: ChildState) {
    if (child.ready || child.restartPending) return;
    const waitedMs = performance.now() - child.startedAtMono;
    if (waitedMs < (child.slowStartWarnings + 1) * ChildSupervisor.slowStartMs) return;
    child.slowStartWarnings += 1;
    this.#logger.warn(
      `Child ${child.idx}/${child.role} has been starting for ${Math.round(waitedMs / 1000)}s and is not ready to serve`,
    );
  }

  crashLoopDetail(): string | null {
    if (!this.#config.devHosted) return null;
    const trafficChildren = [...this.#children.values()].filter((child) => child.role !== "batch");
    if (trafficChildren.length === 0) return null;
    if (!trafficChildren.every((child) => child.status === "crashed")) return null;
    return (
      trafficChildren.map((child) => child.lastErrorMessage ?? child.lastRestartReason).find(Boolean) ??
      "unknown boot error"
    );
  }

  async stopAll(signal: string, waitedMs = 0) {
    for (const child of this.#children.values()) child.restart.cancel();
    // Anything alive after the full budget is stuck or trapping SIGTERM, so escalate straight to SIGKILL.
    const budgetMs = GatewayConfig.childShutdownWaitMs();
    const killAfterMs = Math.max(budgetMs / 2, budgetMs - waitedMs);
    const killAt = Date.now() + killAfterMs;
    await Promise.all(
      [...this.#children.values()].map((child) =>
        ChildProcess.stop(child.proc, {
          ask: () => void this.#children.send(child, { type: "shutdown", signal, killAt } satisfies AkanIpcMessage),
          killAfterMs,
        }),
      ),
    );
    this.#children.clear();
  }
}
