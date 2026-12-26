import { AkanError } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import type { AkanTheme } from "akanjs/fetch";
import type { AkanMetricFamily, AkanMetricsReport } from "akanjs/service";
import { ErrorReporting } from "../../signal/errorReporting";
import type {
  PagePromptEntry,
  PagePromptRun,
  PagePromptRunInput,
  PagePromptVisibleInput,
} from "../../signal/mcp/pagePrompt";
import type { ClientManifest } from "../artifact";
import type { BaseBuildArtifact, CssAsset } from "../buildArtifact";
import type { ContentEncoding } from "../contentEncoding";
import { MetricAggregate } from "../metrics/metricAggregate";
import type { RouteCacheInvalidation, RouteCacheRenderState } from "../shared/cachePolicy";
import { ForwardedError, type SerializedError } from "../shared/forwardedError";
import { PackedChunk } from "../shared/packedChunk";
import type { RscRenderOptions, RscTraceMetadata } from "../shared/ssrTypes";
import type { Unready } from "../shared/unready";
import type { RscPagePromptDrawn } from "../worker/rscStaticApp";
import { type RscAdoptedBundle, RscHostReloads, type RscWorkerReloadInput } from "./rscHostReloads";
import type { RscRedirectMethod, RscRedirectStatus, RscRenderResult } from "./rscHostRenderStream";
import { RscHostRequests } from "./rscHostRequests";
import { RscWorkerIdle } from "./rscWorkerIdle";
import { type RscProcess, RscWorkerProcess, type RscWorkerStatus } from "./rscWorkerProcess";
import { RscWorkerRecycler } from "./rscWorkerRecycler";
import { RscWorkerWatch } from "./rscWorkerWatch";

export type { RscAdoptedBundle, RscReloadFailure, RscWorkerReloadInput } from "./rscHostReloads";
export {
  createIdempotentRscRenderCancel,
  createRscHostRenderStream,
  getRscHostMaxPendingChunks,
  isRscHostPendingChunkOverflow,
  nextRscHostPendingChunkCount,
  type RscPending,
  type RscRedirectMethod,
  type RscRedirectStatus,
  type RscRenderResult,
} from "./rscHostRenderStream";
export type { RscWorkerStatus } from "./rscWorkerProcess";

export interface RscWorkerInvalidateCacheMessage {
  type: "invalidate-cache";
  reason?: string;
  tags?: string[];
  paths?: string[];
}

export function createRscWorkerInvalidateCacheMessage(
  invalidation?: string | RouteCacheInvalidation,
): RscWorkerInvalidateCacheMessage {
  if (!invalidation) return { type: "invalidate-cache" };
  if (typeof invalidation === "string") return { type: "invalidate-cache", reason: invalidation };
  return {
    type: "invalidate-cache",
    reason: invalidation.reason,
    tags: invalidation.tags,
    paths: invalidation.paths,
  };
}

// `collect` spreads `extra` last, so the worker's own pid/rss/… would overwrite the replica's: rename them.
// XXX A new process-level field in `ProcessMetricsCollector.collect` must be added here too, or it shadows the replica.
export function projectRscWorkerProcessMetrics(metrics: AkanMetricsReport): AkanMetricsReport {
  const {
    role: _role,
    pid: _pid,
    startedAt: _startedAt,
    metricFamilies: _metricFamilies,
    trace: _trace,
    reportedAt,
    rssBytes,
    heapTotalBytes,
    heapUsedBytes,
    externalBytes,
    arrayBuffersBytes,
    cpuUserMicros,
    cpuSystemMicros,
    maxRssKb,
    jscHeapSizeBytes,
    jscHeapCapacityBytes,
    jscExtraMemorySizeBytes,
    jscObjectCount,
    jscProtectedObjectCount,
    eventLoopLagMeanMs,
    eventLoopLagP99Ms,
    eventLoopLagMaxMs,
    gcDurationMs,
    ...renderMetrics
  } = metrics;
  return {
    ...renderMetrics,
    rscWorkerReportedAt: reportedAt,
    rscWorkerRssBytes: rssBytes,
    rscWorkerHeapTotalBytes: heapTotalBytes,
    rscWorkerHeapUsedBytes: heapUsedBytes,
    rscWorkerExternalBytes: externalBytes,
    rscWorkerArrayBuffersBytes: arrayBuffersBytes,
    rscWorkerCpuUserMicros: cpuUserMicros,
    rscWorkerCpuSystemMicros: cpuSystemMicros,
    rscWorkerMaxRssKb: maxRssKb,
    rscWorkerJscHeapSizeBytes: jscHeapSizeBytes,
    rscWorkerJscHeapCapacityBytes: jscHeapCapacityBytes,
    rscWorkerJscExtraMemorySizeBytes: jscExtraMemorySizeBytes,
    rscWorkerJscObjectCount: jscObjectCount,
    rscWorkerJscProtectedObjectCount: jscProtectedObjectCount,
    rscWorkerEventLoopLagMeanMs: eventLoopLagMeanMs,
    rscWorkerEventLoopLagP99Ms: eventLoopLagP99Ms,
    rscWorkerEventLoopLagMaxMs: eventLoopLagMaxMs,
    rscWorkerGcDurationMs: gcDurationMs,
  };
}

type RscInMsg =
  | { type: "hello" }
  | { type: "ready" }
  | { type: "alive" }
  | { type: "reloaded"; buildId: number; reloadId?: number; pagesBundlePath?: string }
  | {
      type: "meta";
      requestId: string;
      theme?: AkanTheme;
      status?: number;
      unready?: Unready | null;
      trace?: RscTraceMetadata;
      encoding?: ContentEncoding;
    }
  | { type: "theme"; requestId: string; theme?: AkanTheme }
  | { type: "cache-state"; requestId: string; state: RouteCacheRenderState }
  | { type: "chunk"; requestId: string; data: Uint8Array; packed?: boolean }
  | { type: "end"; requestId: string }
  | { type: "redirect"; requestId: string; location: string; method?: RscRedirectMethod; status?: RscRedirectStatus }
  | {
      type: "late-redirect";
      requestId: string;
      location: string;
      method?: RscRedirectMethod;
      status?: RscRedirectStatus;
    }
  | { type: "late-not-found"; requestId: string }
  | { type: "not-found"; requestId: string }
  | { type: "metrics"; metrics: AkanMetricsReport }
  | { type: "log.records"; records: LogRecord[]; dropped?: number }
  | {
      type: "render-error";
      error: SerializedError;
      digest: string | null;
      routeId: string | null;
      traceId: string | null;
    }
  | { type: "page-prompts.result"; requestId: string; result: PagePromptEntry[] }
  | { type: "page-prompt.result"; requestId: string; result: PagePromptRun }
  | { type: "page-prompt.draw.result"; requestId: string; result: RscPagePromptDrawn }
  | { type: "page-prompts.visible.result"; requestId: string; result: string[] }
  | { type: "web-manifest.result"; requestId: string; result: unknown }
  | { type: "public-routes.result"; requestId: string; result: string[] }
  | {
      type: "error";
      requestId: string;
      message: string;
      unready?: Unready | null;
      buildId?: number;
      reloadId?: number;
      running?: RscAdoptedBundle;
      /** Set when the worker refused a render for naming a manifest revision it does not hold. */
      manifestRevision?: number;
    };

export class RscWorker {
  static readonly #queuedRespawns = 2;
  readonly ready: Promise<void>;
  #logger = new Logger("RscWorker");
  readonly #worker: RscWorkerProcess;
  readonly #requests: RscHostRequests;
  readonly #recycler: RscWorkerRecycler;
  readonly #idle: RscWorkerIdle;
  readonly #watch: RscWorkerWatch;
  readonly #reloads: RscHostReloads;
  readonly #families = new MetricAggregate();
  //? Sends a booting replacement could not take: a worker the host falls back to gets them again.
  #droppedWhileBooting = false;
  onLogRecords: ((records: LogRecord[], dropped: number) => void) | null = null;
  #logLevel: number | null = null;
  readonly #failBeforeReady: boolean;

  constructor(artifact: BaseBuildArtifact, { failBeforeReady = false }: { failBeforeReady?: boolean } = {}) {
    this.#failBeforeReady = failBeforeReady;
    //? Before the spawn: an artifact that fails a read must leave no worker running.
    const read = RscHostReloads.readArtifact(artifact);
    const logger = this.#logger;
    const worker = new RscWorkerProcess(logger, {
      onMessage: (message, proc) => this.#handleMessage(message as RscInMsg, proc),
      onExit: (proc, code) => this.#handleExit(proc, code),
      onSleep: () => this.#families.retire(0),
      logRecords: () => this.onLogRecords,
    });
    const requests = new RscHostRequests(worker, logger);
    const recycler = new RscWorkerRecycler(worker, requests, logger);
    this.#worker = worker;
    this.#requests = requests;
    this.#recycler = recycler;
    this.#idle = new RscWorkerIdle(worker, requests, recycler, logger);
    this.#watch = new RscWorkerWatch(worker, requests, logger);
    this.#reloads = new RscHostReloads(read, worker, recycler);
    this.ready = worker.ready;
  }

  renderWithMeta(req: Request, options: RscRenderOptions = {}): Promise<RscRenderResult> {
    return this.#requests.render(req, options);
  }

  listPagePrompts(): Promise<PagePromptEntry[]> {
    return this.#requests.call<PagePromptEntry[]>((requestId) => ({ type: "page-prompts", requestId }));
  }

  runPagePrompt(input: PagePromptRunInput): Promise<PagePromptRun> {
    return this.#requests.call<PagePromptRun>((requestId) => ({ type: "page-prompt.run", requestId, input }));
  }

  //? Raced here as well as in the worker: a worker stuck on a synchronous loop never reads its own deadline.
  async drawPagePrompt(
    input: PagePromptRunInput,
    clientManifest: ClientManifest | undefined,
    deadlineMs: number,
  ): Promise<RscPagePromptDrawn> {
    const deadlineAt = performance.now() + deadlineMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(new AkanError("rscWorkerFailed", `static app "${input.name}" passed its ${deadlineMs} ms deadline`)),
        Math.max(0, deadlineMs),
      );
    });
    const drawn = this.#requests.call<RscPagePromptDrawn>((requestId) => ({
      type: "page-prompt.draw",
      requestId,
      input,
      clientManifest,
      deadlineMs: Math.max(0, deadlineAt - performance.now()),
    }));
    try {
      return await Promise.race([drawn, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  visiblePagePrompts(input: PagePromptVisibleInput): Promise<string[]> {
    return this.#requests.call<string[]>((requestId) => ({ type: "page-prompts.visible", requestId, input }));
  }

  /** The root layout's `.manifest()` for `basePath`, in the browser's keys; `null` when it declares none. */
  webManifest(basePath: string | null): Promise<unknown> {
    return this.#requests.call<unknown>((requestId) => ({ type: "web-manifest", requestId, basePath }));
  }

  /** The patterns of the pages a visitor with no session can open and a search engine may keep. */
  publicRoutes(): Promise<string[]> {
    return this.#requests.call<string[]>((requestId) => ({ type: "public-routes", requestId }));
  }

  invalidateRouteResultCache(invalidation?: string | RouteCacheInvalidation): void {
    if (this.#worker.status !== "ready") {
      this.#droppedWhileBooting = true;
      return;
    }
    try {
      this.#worker.proc.send(createRscWorkerInvalidateCacheMessage(invalidation));
    } catch (error) {
      this.#logger.warn(
        `rsc worker cache invalidate send failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  kill(): void {
    const idle = this.#worker.status === "idle";
    this.#worker.killed = true;
    this.#worker.status = "stopped";
    this.#idle.stop();
    this.#watch.stop();
    this.#worker.restart.cancel();
    this.#recycler.stop();
    //? Already told to stop: a second SIGTERM would end one that is flushing its telemetry.
    if (!idle) RscWorkerProcess.terminate(this.#worker.proc);
  }

  setLogLevel(minSev: number | null) {
    this.#logLevel = minSev;
    if (this.#worker.status !== "ready") this.#droppedWhileBooting = true;
    this.#sendLogLevel();
  }

  #sendLogLevel() {
    if (this.#worker.status !== "ready") return;
    try {
      this.#worker.proc.send({ type: "log-level", minSev: this.#logLevel });
    } catch {
      // The worker is gone; the `ready` of its replacement re-sends the level.
    }
  }

  get status(): RscWorkerStatus {
    return RscWorkerIdle.readiness(this.#worker);
  }

  getMetrics(): AkanMetricsReport {
    return Object.assign(projectRscWorkerProcessMetrics(this.#worker.lastWorkerMetrics), {
      rscWorkerPid: this.#worker.status === "idle" ? undefined : this.#worker.proc.pid,
      rscWorkerStatus: this.#worker.status,
      rscWorkerRestartCount: this.#worker.restartCount,
      rscWorkerRecycleCount: this.#recycler.recycleCount,
      rscWorkerLastRecycleReason: this.#recycler.lastRecycleReason,
      rscPendingRenderCount: this.#requests.pending.size,
      rscQueuedSendCount: this.#requests.queuedSends.length,
      rscHostPendingChunkOverflowCount: this.#requests.hostPendingChunkOverflowCount,
    });
  }

  metricFamilies(): AkanMetricFamily[] {
    return this.#families.families();
  }

  restartWhenIdle(reason: string): boolean {
    return this.#recycler.restartWhenIdle(reason);
  }

  updateCssAssets(cssAssets: Record<string, CssAsset>): void {
    this.#reloads.cssAssets = cssAssets;
    if (this.#worker.status !== "ready") {
      this.#droppedWhileBooting = true;
      return;
    }
    try {
      this.#worker.proc.send({ type: "updateCssAssets", cssAssets });
    } catch {
      // A worker that died mid-send gets the new value from the init reply to its next hello.
    }
  }

  /** Resolves with the pages bundle the worker runs once it has taken this reload, or a later one. */
  reload(input: RscWorkerReloadInput): Promise<RscAdoptedBundle> {
    return this.#reloads.reload(input);
  }

  #handleMessage(message: RscInMsg, proc: RscProcess): void {
    if (proc !== this.#worker.proc && !(this.#recycler.isRetiring(proc) && RscWorker.#answersRequest(message))) return;
    //? A stopping worker may still sample itself, and its numbers would outlive it.
    if (this.#worker.status === "idle" && message.type === "metrics") return;
    if (message.type === "cache-state") {
      this.#requests.pending.get(message.requestId)?.onCacheState?.(message.state);
      return;
    }
    switch (message.type) {
      case "hello":
        // A respawned worker asks for config first; this is what carries the latest reload(...) state across a crash.
        this.#worker.booting = proc;
        this.#reloads.sendInit();
        return;
      case "ready":
        this.#worker.booting = null;
        this.#worker.status = "ready";
        this.#worker.wokeAtMono = null;
        this.#reloads.answerSentReloads();
        this.#droppedWhileBooting = false;
        this.#worker.restart.reset();
        this.#worker.resolveReady();
        this.#recycler.finishRollingRecycle();
        this.#idle.onReady();
        //? A stylesheet update sent after its hello was held while it booted, and queued renders must not see the old one.
        if (this.#reloads.cssAssets !== this.#reloads.init.cssAssets) this.updateCssAssets(this.#reloads.cssAssets);
        this.#requests.flushQueuedSends();
        if (this.#logLevel !== null) this.#sendLogLevel();
        this.#reloads.adoptInit();
        return;
      case "alive":
        this.#watch.onAlive();
        return;
      case "reloaded":
        this.#reloads.onReloaded(message, proc);
        return;
      case "chunk":
        this.#requests.pending.get(message.requestId)?.onChunk(PackedChunk.bytesOf(message));
        return;
      case "meta":
        this.#requests.pending.get(message.requestId)?.onMeta?.({
          theme: message.theme,
          status: message.status,
          unready: message.unready,
          trace: message.trace,
          encoding: message.encoding,
        });
        return;
      case "theme":
        this.#requests.pending.get(message.requestId)?.onTheme?.(message.theme);
        return;
      case "end":
        this.#requests.resolvePending(message.requestId, (p) => p.onEnd());
        return;
      case "redirect":
        this.#requests.resolvePending(message.requestId, (p) =>
          p.onRedirect?.(message.location, message.method ?? "replace", message.status ?? 307),
        );
        return;
      case "late-redirect":
        this.#requests.pending
          .get(message.requestId)
          ?.onLateRedirect?.(message.location, message.method ?? "replace", message.status ?? 307);
        return;
      case "late-not-found":
        this.#requests.pending.get(message.requestId)?.onLateNotFound?.();
        return;
      case "not-found":
        this.#requests.resolvePending(message.requestId, (p) => p.onNotFound?.());
        return;
      case "metrics":
        this.#worker.lastWorkerMetrics = message.metrics;
        this.#families.update(0, message.metrics);
        this.#recycler.maybeRecycleFromMetrics(message.metrics);
        return;
      case "log.records":
        this.onLogRecords?.(message.records, message.dropped ?? 0);
        return;
      case "render-error":
        ErrorReporting.report(new ForwardedError(message.error), {
          source: "render",
          digest: message.digest,
          routeId: message.routeId,
          traceId: message.traceId,
        });
        return;
      case "page-prompts.result":
      case "page-prompt.result":
      case "page-prompt.draw.result":
      case "page-prompts.visible.result":
      case "web-manifest.result":
      case "public-routes.result":
        this.#requests.settleCall(message.requestId, (call) => call.resolve(message.result));
        return;
      case "error":
        if (message.requestId === "__init__") {
          if (!this.#worker.readyResolved) {
            this.#reloads.rejectReload(String(message.message));
            this.#worker.rejectReady(new AkanError("rscWorkerFailed", String(message.message)));
          } else {
            this.#bootFailed(proc, String(message.message));
            RscWorkerProcess.terminate(proc);
          }
          return;
        }
        if (message.requestId === "__reload__") {
          this.#reloads.onReloadFailed(message, proc);
          return;
        }
        if (
          this.#requests.settleCall(message.requestId, (call) =>
            call.reject(new AkanError("rscWorkerFailed", String(message.message))),
          )
        )
          return;
        if (message.manifestRevision !== undefined) this.#requests.forgetManifest();
        this.#requests.resolvePending(message.requestId, (p) =>
          p.onError(String(message.message), undefined, message.unready),
        );
        return;
    }
  }

  //? All the host still takes from a worker it is replacing: its samples and reloads would pass for the new one's.
  static #answersRequest(message: RscInMsg): boolean {
    if (message.type === "render-error" || message.type === "log.records") return true;
    return "requestId" in message && message.requestId !== "__init__" && message.requestId !== "__reload__";
  }

  /** The page request's headers as the worker sees them, `x-real-ip` being only the address the host resolved. */
  static workerHeaders(req: Request, clientIp: string | null | undefined): Record<string, string> {
    return RscHostRequests.workerHeaders(req, clientIp);
  }

  //* A respawned or replacement worker that could not boot its hello's state. Covered (no reload came since), the host
  //* goes back to the bundle that runs; newer, the fix boots next. A replacement hands its queue back to the worker it
  //* was to replace while that one lives, which then takes the fix in place or recycles again; otherwise it is a crash.
  #bootFailed(proc: RscProcess, message: string): boolean {
    this.#worker.booting = null;
    this.#logger.error(`[rsc] worker init error on restart: ${message}`);
    const covered = this.#reloads.rejectIfCovered(message);
    const rolling = proc === this.#worker.proc ? this.#recycler.rollingRecycle : null;
    this.#recycler.rollingRecycle = null;
    if (!rolling || !RscWorkerProcess.isAlive(rolling.oldProc)) return false;
    this.#worker.proc = rolling.oldProc;
    this.#worker.status = "ready";
    this.#worker.reloadsSinceSpawn = rolling.reloadsSinceSpawn;
    if (this.#droppedWhileBooting) {
      this.#droppedWhileBooting = false;
      this.updateCssAssets(this.#reloads.cssAssets);
      this.#sendLogLevel();
      this.invalidateRouteResultCache();
    }
    this.#requests.flushQueuedSends();
    if (!covered) this.#reloads.sendPendingReload();
    return true;
  }

  #handleExit(proc: RscProcess, code: number | null): void {
    const err = new AkanError("rscWorkerStopped", `rsc worker exited with code ${code}`);
    //? A replaced worker's exit takes only what it still held: a replacement boots on, with nothing to fall back to.
    if (proc !== this.#worker.proc) {
      this.#recycler.forget(proc);
      this.#requests.failRequests(err, (requestId) => this.#requests.holderOf(requestId) === proc);
      return;
    }
    if (this.#worker.status === "idle") return;
    //? Exiting while it imports the pages bundle (a `process.exit` at a module's top level) fails the boot like a throw:
    //? a first boot rejects `ready`, as its init error would, instead of restarting into the same exit forever. A kill
    //? from outside (an OOM) is a crash, not the bundle's.
    if (proc === this.#worker.booting && !this.#worker.killed && proc.signalCode === null) {
      const message = `rsc worker exited with code ${code} while loading the pages bundle`;
      if (this.#worker.readyResolved && this.#bootFailed(proc, message)) return;
      if (!this.#worker.readyResolved) {
        this.#worker.booting = null;
        this.#worker.status = "stopped";
        this.#requests.failRequests(new AkanError("rscWorkerFailed", message));
        this.#reloads.rejectReload(message);
        this.#worker.rejectReady(new AkanError("rscWorkerFailed", message));
        return;
      }
    }

    //? Only what this worker was sent: a request still queued never reached it, and the respawn takes it. That holds
    //? across a crash and a respawn that failed to boot, not a crash loop, where it would wait forever.
    const keepsQueue = this.#worker.restart.attempts < RscWorker.#queuedRespawns;
    this.#requests.failRequests(err, (requestId) => {
      const holder = this.#requests.holderOf(requestId);
      return holder ? holder === proc : !keepsQueue;
    });

    if (this.#worker.killed) {
      this.#worker.status = "stopped";
      this.#requests.failRequests(err);
      this.#reloads.rejectReload(err.message, err.code);
      return;
    }
    if (this.#failBeforeReady && !this.#worker.readyResolved) {
      this.#worker.status = "stopped";
      this.#requests.failRequests(err);
      this.#reloads.rejectReload(err.message, err.code);
      this.#worker.rejectReady(err);
      return;
    }

    this.#worker.scheduleRestart();
  }
}
