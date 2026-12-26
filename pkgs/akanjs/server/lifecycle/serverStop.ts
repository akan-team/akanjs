import type { AkanServer } from "../akanServer";
import type { DiLifecycle } from "../di/diLifecycle";
import type { ServerLogging } from "../logging/serverLogging";
import { statementMetrics } from "../metrics/statementMetrics";
import { OtlpExporter } from "../otlp/otlpExporter";
import type { ServerListener } from "../routing/serverListener";
import { ServerConfig } from "../serverConfig";
import type { ServerMetrics } from "../serverMetrics";
import type { WebMount } from "../web/webMount";
import { HeldWork } from "./heldWork";

type ServerStopOwner = Pick<AkanServer, "logger" | "shutdownTimeoutMs" | "status">;

interface ServerStopProps {
  owner: ServerStopOwner;
  di: DiLifecycle;
  listener: ServerListener;
  logging: ServerLogging;
  metrics: ServerMetrics;
  web: WebMount;
}

export class ServerStop {
  readonly #owner: ServerStopOwner;
  readonly #di: DiLifecycle;
  readonly #logging: ServerLogging;
  readonly #metrics: ServerMetrics;
  readonly #web: WebMount;
  readonly #heldWork: HeldWork;

  constructor({ owner, di, listener, logging, metrics, web }: ServerStopProps) {
    this.#owner = owner;
    this.#di = di;
    this.#logging = logging;
    this.#metrics = metrics;
    this.#web = web;
    this.#heldWork = new HeldWork(owner, di, listener, logging);
  }

  get told() {
    return this.#heldWork.stopTold;
  }

  async run() {
    if (this.#owner.status === "stopped") return;
    const { logger } = this.#owner;
    const now = performance.now();
    this.#heldWork.begin();
    try {
      logger.info("Shutting down gracefully...");
      this.#owner.status = "stopping";
      this.#metrics.stop();
      this.#di.getWebsocketAdaptor()?.clearEventHandler();
      await this.#web.release("the server stopped before the first base build finished");
      await this.#heldWork.settle();
      this.#web.dispose();
      await statementMetrics.planCheck?.flush();
      await this.#heldWork.cleanUp();
      this.#owner.status = "stopped";
      logger.info(`Shutdown completed successfully in ${Math.round(performance.now() - now)}ms`);
    } catch (error) {
      //? The failure line that reaches the gateway: logging closes below, before a caller could log its own.
      logger.error(`Error during shutdown: ${error instanceof Error ? error.message : String(error)}`);
      this.#owner.status = "stopped";
      throw error;
    } finally {
      const flushMs = Math.min(OtlpExporter.shutdownBudgetMs, this.#heldWork.flushMs);
      await OtlpExporter.shutdown(ServerConfig.exportFlushBudgetMs(now, flushMs));
      // Last, so the lines above still have a hub — and in ndjson mode a stdout — to reach.
      await this.#logging.stop();
    }
  }
}
