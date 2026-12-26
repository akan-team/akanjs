import type { Logger } from "akanjs/common";
import { type AkanIpcMessage, type AkanRscWorkerStatus, ServerHold, ServerWake } from "akanjs/service";
import { replicaIdxOf } from "../../common/replicaIdx";
import { timerMs } from "../../common/timerMs";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import type { AkanServer } from "../akanServer";
import type { ServerLogging } from "../logging/serverLogging";
import type { WebRouter } from "../web/webRouter";
import { OrphanGroup } from "./orphanGroup";
import { ProcessExit } from "./processExit";
import type { StopMessage } from "./stopTime";

type ParentChannelOwner = Pick<AkanServer, "logger" | "serverMode" | "shutdownTimeoutMs" | "stop" | "status">;

interface BoundServer {
  unix?: string;
  port?: number;
  wsPort?: number;
  webPending?: boolean;
  hostedPaths?: string[];
  unsignedMcp?: Extract<AkanIpcMessage, { type: "ready" }>["unsignedMcp"];
}

export class ParentChannel {
  static readonly #parentLeadsWithinMs = 500;

  readonly #owner: ParentChannelOwner;
  readonly #logger: Logger;
  readonly #logging: Pick<ServerLogging, "setMinSev">;
  readonly #webRouter: () => WebRouter | null;
  readonly rscWorker: () => AkanRscWorkerStatus;
  readonly #parentLeaving = Promise.withResolvers<void>();
  #parentGone: boolean = false;
  #orphanExiting = false;

  constructor(
    owner: ParentChannelOwner,
    logging: Pick<ServerLogging, "setMinSev">,
    webRouter: () => WebRouter | null,
    rscWorker: () => AkanRscWorkerStatus = () => webRouter()?.rscWorkerStatus ?? null,
  ) {
    this.#owner = owner;
    this.#logger = owner.logger;
    this.#logging = logging;
    this.#webRouter = webRouter;
    this.rscWorker = rscWorker;
  }

  get gone() {
    return this.#parentGone;
  }

  /**
   * Whether a signal this process got is the parent's to act on. systemd signals every process of a service at once, and
   * a replica gone while the gateway still answers leaves the gateway with 503s; one signalled alone stops by itself.
   */
  async leadsStop(): Promise<boolean> {
    if (!process.env.AKAN_CHILD_SOCKET || !process.send || !process.connected) return false;
    return await Promise.race([
      this.#parentLeaving.promise.then(() => true),
      Bun.sleep(ParentChannel.#parentLeadsWithinMs).then(() => false),
    ]);
  }

  /** `stopTold` hears what the parent says of a stop, ahead of the stop itself. */
  register(stopTold: (message: StopMessage) => void = () => undefined) {
    if (!process.listeners("disconnect").includes(this.#handleParentDisconnect)) {
      process.on("message", (message) => this.#handleIpcMessage(message as AkanIpcMessage, stopTold));
      process.on("disconnect", this.#handleParentDisconnect);
    }
    //? A channel that closed before these listeners existed never calls them; `connected` is what is left of it.
    if (process.send && !process.connected) this.#handleParentDisconnect();
  }

  ready(bound: BoundServer | null) {
    const self = {
      type: "ready",
      pid: process.pid,
      replicaIdx: replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0,
      role: this.#owner.serverMode,
    } as const;
    if (!bound) return this.#send(self);
    const { unix, port, wsPort, webPending, hostedPaths, unsignedMcp } = bound;
    this.#send({
      ...self,
      upstream: unix ? { type: "unix", socketPath: unix } : { type: "tcp", host: "127.0.0.1", port: Number(port) },
      wsUpstream: typeof wsPort === "number" ? { type: "tcp", host: "127.0.0.1", port: wsPort } : undefined,
      crossSite: CrossSiteGuard.option(),
      rscWorker: this.rscWorker(),
      ...(webPending ? { webPending } : {}),
      ...(hostedPaths ? { hostedPaths } : {}),
      ...(unsignedMcp ? { unsignedMcp } : {}),
    });
  }

  //? Bun answers a send on a closed channel with false and throws nothing.
  #send(message: AkanIpcMessage) {
    if (process.send?.(message) === false) this.#handleParentDisconnect();
  }

  // Fires when the gateway dies, even by SIGKILL; exiting keeps orphan replicas from holding ports into the next boot.
  readonly #handleParentDisconnect = () => {
    if (this.#parentGone) return;
    this.#parentGone = true;
    this.#logger.warn("Parent IPC channel closed; shutting down to avoid an orphaned replica");
    setTimeout(() => this.#exitOrphaned(1), timerMs(this.#owner.shutdownTimeoutMs + 1_000));
    void this.#owner
      .stop()
      .then(() => this.#exitOrphaned(0))
      .catch(() => this.#exitOrphaned(1));
  };

  #exitOrphaned(code: number) {
    if (this.#orphanExiting) return;
    this.#orphanExiting = true;
    OrphanGroup.exit(code);
  }

  async #answerPing(ping: Extract<AkanIpcMessage, { type: "health.ping" }>) {
    //? A wake time that cannot be read answers as now: the host then leaves this server up rather than sleep past it.
    //? Not once stopping: with some of its sources already gone the answer would be a part of the work left.
    const stopping = this.#owner.status === "stopping" || this.#owner.status === "stopped";
    const wakeAt = ping.idle && !stopping ? await ServerWake.next().catch(() => Date.now()) : undefined;
    process.send?.({
      type: "health.pong",
      nonce: ping.nonce,
      sentAt: ping.sentAt,
      pid: process.pid,
      rscWorker: this.rscWorker(),
      holds: ServerHold.count,
      ...(wakeAt === undefined ? {} : { wakeAt }),
    } satisfies AkanIpcMessage);
  }

  #handleIpcMessage(message: AkanIpcMessage, stopTold: (message: StopMessage) => void) {
    if (!message || typeof message !== "object") return;
    if (message.type === "health.ping") void this.#answerPing(message);
    else if (message.type === "log.level") {
      this.#logging.setMinSev(message.minSev);
      this.#webRouter()?.setLogLevel(message.minSev);
    } else if (message.type === "leaving") {
      this.#parentLeaving.resolve();
      stopTold(message);
    } else if (message.type === "shutdown") {
      stopTold(message);
      void this.#owner
        .stop()
        .then(() => ProcessExit.with(0))
        .catch(() => ProcessExit.with(1));
    }
  }
}
