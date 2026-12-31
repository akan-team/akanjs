import fs from "node:fs";
import path from "node:path";
import { Logger } from "akanjs/common";
import type { BuilderMessage } from "akanjs/server/buildContract";
import { AppBin } from "../app/appBin";
import type { App } from "../command";
import { BuildTarget } from "../frontendBuild/buildTarget";
import type { DevStdioMode } from "../incrementalBuilder";
import { createTunnel } from "../tunnel/createTunnel";
import { DevEnv } from "../workspace/devEnv";
import { BackendImportGraph } from "./BackendImportGraph";
import { BuilderGap } from "./builderGap";
import { BuilderRequestRelay } from "./builderRequestRelay";
import { BuilderRssRecycler } from "./builderRssRecycler";
import { DevBackend } from "./devBackend";
import { DevBootLatch } from "./devBootLatch";
import { DevBuilder } from "./devBuilder";
import { DevBuildStatusBoard } from "./devBuildStatusBoard";
import {
  type DevHostEvent,
  type DevHostState,
  devHostStateOf,
  redisTunnelPolicy,
  UNAVAILABLE_REDIS_HOST,
} from "./devHostState";
import { DevIdleSuspend } from "./devIdleSuspend";
import { DevMetadataRestart } from "./devMetadataRestart";
import { DevPort } from "./devPort";
import { DevRecycler } from "./devRecycler";
import { DevStartTimeline } from "./devStartTimeline";
import { InstallWait } from "./installWait";
import { ProcessRss } from "./processRss";

export class AkanAppHost {
  readonly logger = new Logger("AkanAppHost");
  readonly stdio: DevStdioMode;
  readonly env: Record<string, string>;
  readonly #onDevEvent: ((event: DevHostEvent) => void) | null;
  #lastDevState: DevHostState | null = null;
  readonly #bootLatch = new DevBootLatch(() => this.#onDevEvent?.({ app: this.app.name, booted: true }));
  #stopping = false;
  //? `pending`: a start is building its first artifact and nothing is on disk; `built`: it is; `settled`: no start runs.
  #firstArtifact: "pending" | "built" | "missing" | "settled" = "settled";
  #builderMessageQueue: Promise<void> = Promise.resolve();
  readonly #backendGraph: BackendImportGraph;
  readonly #statuses: DevBuildStatusBoard;
  readonly #backend: DevBackend;
  readonly #gap: BuilderGap;
  readonly #requests: BuilderRequestRelay;
  readonly #rss: BuilderRssRecycler;
  readonly #builder: DevBuilder;
  readonly #idle: DevIdleSuspend;
  readonly #recycler: DevRecycler;
  readonly #metadata: DevMetadataRestart;
  readonly #timeline: DevStartTimeline;
  readonly #installs: InstallWait;
  constructor(
    private readonly app: App,
    {
      env,
      stdio = "inherit",
      onDevEvent,
    }: { env: Record<string, string>; stdio?: DevStdioMode; onDevEvent?: (event: DevHostEvent) => void },
  ) {
    this.env = env;
    this.stdio = stdio;
    this.#onDevEvent = onDevEvent ?? null;
    this.#backendGraph = new BackendImportGraph(app, this.logger);
    const { logger } = this;
    const graph = this.#backendGraph;
    const isStopping = () => this.#stopping;
    this.#installs = new InstallWait(app.workspace.workspaceRoot, logger, (names, { hasPages }) =>
      this.#restartOnInstalled(names, hasPages),
    );
    const statuses = new DevBuildStatusBoard(logger, (status) => this.#installs.note(status));
    this.#statuses = statuses;
    this.#timeline = new DevStartTimeline(logger);
    this.#backend = new DevBackend(
      app,
      { env, stdio, logger, statuses, graph },
      {
        isStopping,
        emit: (state, detail) => {
          if (state === "ready") {
            this.#timeline.mark("backendReady");
            this.#installs.serves("backend");
          }
          this.#emitDevEvent(state, detail);
        },
        beforeSpawn: () => {
          this.#timeline.mark("backendSpawned");
          // Before the spawn: the new backend numbers its requests from 1 again, so old answers must not reach it.
          this.#requests.startGeneration();
          this.#requests.discard("the backend restarted while the builder was away");
        },
        awaitsArtifact: () => this.#firstArtifact === "pending",
        toBuilder: (message) => this.#requests.send(message),
      },
    );
    this.#metadata = new DevMetadataRestart({ logger, statuses, backend: this.#backend });
    this.#gap = new BuilderGap({ graph, backend: this.#backend, logger });
    this.#requests = new BuilderRequestRelay(
      { logger, env },
      {
        builder: () => this.#builder.current,
        toBackend: (message) => this.#backend.send(message),
        markActivity: () => this.#idle.markActivity(),
        away: () => this.#idle.away,
        wake: (reason) => void this.#idle.wake(reason),
      },
    );
    this.#rss = new BuilderRssRecycler(
      { logger, statuses },
      {
        builder: () => this.#builder.current,
        away: () => this.#idle.away,
        restartQueued: () => this.#recycler.pending || this.#metadata.pending || this.#backend.restartScheduled,
        onRecycle: () => this.#gap.open("builder recycle"),
      },
    );
    this.#builder = new DevBuilder(
      app,
      { env, stdio, logger },
      {
        isStopping,
        onMessage: (message) => this.#enqueueBuilderMessage(message),
        onAway: () => this.#gap.open("builder replacement"),
        onReady: () => {
          this.#timeline.mark("builderReady");
          this.#requests.flush();
        },
        onBaseBuilt: (phaseMs) => {
          this.#timeline.baseBuilt(phaseMs);
          this.#installs.serves("pages");
          //? A builder retried inside one start wrote the artifact again, under a backend that booted on the first.
          //? The same for the save that fixed a failed first build: the backend booted without pages, and mounts them at boot.
          if (this.#firstArtifact === "built" || this.#firstArtifact === "missing")
            this.#backend.scheduleRestart({ files: [], roles: [] });
          if (this.#firstArtifact === "pending") this.#firstArtifact = "built";
          else if (this.#firstArtifact === "missing") this.#firstArtifact = "settled";
        },
        onRestartReady: () => {
          this.logger.verbose("[builder-recovery] builder ready after restart; replaying latest state");
          this.#backend.replay();
          this.#requests.flush();
          void this.#gap.restartBackendForChanges();
          void this.#rss.checkRecycledFloor();
        },
        onStartFailed: () => this.#requests.fail("builder failed to start"),
        onStop: () => this.#rss.cancel(),
        onRecovered: (reason) => this.#recycler.builderRecovered(reason),
      },
    );
    this.#idle = new DevIdleSuspend(
      app,
      { logger },
      {
        readiness: () => ({
          builderReady: this.#builder.current?.status === "ready",
          backendReady: this.#backend.ready,
          buildFailed: this.#statuses.failing,
          restartPending: this.#restartPending,
        }),
        release: (detail) => {
          this.#emitDevEvent("suspended", detail);
          this.#builder.stop();
          this.#gap.open("idle suspend");
        },
        wake: (batch) => this.#recycler.applyIdleWake(batch),
        wakeFailed: (files) => this.#builder.scheduleRecovery({ files }),
        flushHeld: () => this.#requests.flush(),
        awake: () => this.#emitDevEvent(devHostStateOf(this.#backend.lifecycleState, this.#backend.gaveUp)),
      },
    );
    this.#recycler = new DevRecycler(app, {
      env,
      logger,
      isStopping,
      graph,
      statuses,
      backend: this.#backend,
      builder: this.#builder,
      gap: this.#gap,
      rss: this.#rss,
      metadata: this.#metadata,
      installs: this.#installs,
    });
  }
  #emitDevEvent(state: DevHostState, detail?: string) {
    if (!this.#onDevEvent || state === this.#lastDevState) return;
    this.#lastDevState = state;
    this.#onDevEvent({ app: this.app.name, state, ...(detail ? { detail } : {}) });
    if (state === "ready") this.#bootLatch.ready();
  }
  async start() {
    if (this.#backend.running) await this.#backend.stop();
    if (this.#builder.current) this.#builder.stop();
    const port = new DevPort(this.env);
    if (!port.isFree) await port.whenFreeFor(this.app);
    this.#timeline.begin();
    this.#installs.begin();
    const artifactFile = path.join(BuildTarget.artifactDirOf(this.app.cwdPath), "base-artifact.json");
    //? Beside the build only when nothing is on disk: the backend would boot on an artifact an earlier start left.
    this.#firstArtifact = fs.existsSync(artifactFile) ? "settled" : "pending";
    const prepared = Promise.all([this.#prepareDatabase("redis"), this.#backendGraph.refresh()]).then(([redisHost]) => {
      Object.assign(this.env, { REDIS_HOST: redisHost });
      if (this.#firstArtifact !== "settled") this.#backend.start();
    });
    try {
      await Promise.all([this.#builder.start(), prepared]);
    } catch (error) {
      this.#firstArtifact = "settled";
      if (!this.#stopping) await this.#backend.stop();
      throw error;
    }
    const artifactMissing = this.#firstArtifact === "pending" && !fs.existsSync(artifactFile);
    this.#firstArtifact = artifactMissing ? "missing" : "settled";
    //? The boot build failed and its builder waits for the fix: a backend holding out for the artifact serves no API.
    if (artifactMissing && !this.#stopping) {
      await this.#backend.restarting;
      await this.#backend.stop();
    }
    if (!this.#backend.running) {
      //? Asked again: another start of the app takes the port only once its own build is done.
      if (!port.isFree)
        await port.whenFreeFor(this.app).catch(async (error: unknown) => {
          await this.stop();
          throw error;
        });
      this.#backend.start();
    }
    this.#idle.arm();
    void this.#warnMissingBin();
    return this;
  }
  //? A bin two libs declare differently fails the build that carries it; a dev start has nothing to carry.
  async #warnMissingBin() {
    const names = await this.app
      .getConfig()
      .then((config) => new AppBin(this.app, config).names())
      .catch(() => []);
    const missing = AppBin.missing(names);
    if (missing) this.logger.warn(missing);
  }
  async stop() {
    //? Nothing reapplies once it stops: a pages ok received meanwhile would bring children back after it.
    this.#stopping = true;
    this.#installs.stop();
    this.#recycler.drop();
    this.#metadata.drop();
    this.#idle.stop();
    this.#backend.cancelTimers();
    this.#builder.cancelRecovery();
    //? A stopped builder sends no exit: a start waiting for its ready would sit out the ready timeout, then retry.
    this.#builder.abandonStart(new Error("dev server stopped before the builder was ready"));
    this.#backend.dropPendingRestart();
    // Before the backend goes away, while it can still receive the answer.
    this.#requests.fail("dev server is shutting down");
    await this.#backend.restarting;
    await this.#backend.stop();
    this.#builder.stop();
    return this;
  }
  kill() {
    void this.stop();
  }

  async #prepareDatabase(type: "redis") {
    const environment = DevEnv.read().env;
    const policy = redisTunnelPolicy({ environment, databaseMode: this.env.AKAN_DATABASE_MODE });
    if (policy === "none") return "localhost";
    if (policy === "required") return await createTunnel(type, { app: this.app, environment });
    try {
      return await createTunnel(type, { app: this.app, environment });
    } catch (error) {
      this.logger.warn(
        `${error instanceof Error ? error.message : String(error)} - continuing without Redis: the single database mode does not use it unless an app adaptor does`,
      );
      return UNAVAILABLE_REDIS_HOST;
    }
  }
  #enqueueBuilderMessage(message: BuilderMessage) {
    this.#builderMessageQueue = this.#builderMessageQueue
      .then(() => this.#handleBuilderMessage(message))
      .catch((err) => {
        this.logger.warn(`failed to handle builder message: ${err instanceof Error ? err.message : String(err)}`);
      });
  }
  #restartOnInstalled(names: string[], hasPages: boolean) {
    this.logger.info(`${names.join(", ")} can be found now; restarting the ${hasPages ? "backend" : "dev server"}`);
    if (hasPages) {
      this.#backend.scheduleRestart({ files: [], roles: [] });
      return;
    }
    const files = [path.join(this.app.workspace.workspaceRoot, "package.json")];
    this.#builderMessageQueue = this.#builderMessageQueue.then(() =>
      this.#recycler.apply({ kinds: ["config"], files }),
    );
  }
  async #handleBuilderMessage(message: BuilderMessage) {
    if (this.#stopping) return;
    this.#idle.markActivity();
    this.#builder.trackGeneration(message);
    if (message.type === "build-status") {
      this.#statuses.record(message.data);
      this.#metadata.settle(message.data);
      this.#backend.sendOrQueueStatus(message.data);
      this.#backend.reviveAfterGreenBuild(message.data);
      await this.#recycler.resumeFailed(message.data);
      return;
    }
    if (message.type === "builder-metrics") {
      this.#rss.handleMetrics(message.data);
      return;
    }
    if (message.type === "boot-armed") {
      this.logger.verbose("[builder] boot builds settled");
      this.#bootLatch.armed();
      return;
    }
    if (message.type === "pages-updated" || message.type === "css-updated") {
      const recycled = message.data.reason === "builder-recycle";
      if (recycled && !this.#statuses.shouldRelayRecycled(message)) return;
      this.#statuses.recordLastGood(message, { supersede: recycled });
    }
    if (message.type === "invalidate") {
      await this.#recycler.handleInvalidate(message);
      return;
    }
    if (message.type === "build-route-res" || message.type === "build-csr-res" || message.type === "build-graph-res") {
      const answer = this.#requests.settle(message);
      if (!answer) {
        this.logger.verbose(`[builder] dropped a ${message.type} no live backend is waiting for (id=${message.id})`);
        return;
      }
      this.#backend.send(answer);
      return;
    }
    if (this.#metadata.holds(message)) return;
    this.#backend.send(message);
  }
  get #restartPending(): boolean {
    return (
      this.#recycler.pending ||
      this.#metadata.pending ||
      this.#backend.restartPending ||
      this.#builder.recovering ||
      this.#rss.armed
    );
  }
  /** Null when unreadable, meaning "no new information", never zero. */
  static async readProcessRssBytes(pid: number): Promise<number | null> {
    return await ProcessRss.bytesOf(pid);
  }
  /** `AKAN_DEV_IDLE_SUSPEND_MS=0` keeps the builder resident for the whole session. */
  static idleSuspendMs(): number | null {
    return DevIdleSuspend.idleMs();
  }
}
