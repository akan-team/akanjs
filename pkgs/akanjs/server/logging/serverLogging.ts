import { Logger } from "akanjs/common";
import { resolveRuntimeDir } from "../lifecycle/runtimeDir";
import type { WebRouter } from "../web/webRouter";
import { LogForwarder } from "./logForwarder";
import { LogHubStack } from "./logHubStack";

export class ServerLogging {
  readonly #solo: boolean;
  readonly #logger: Logger;
  readonly #stack: LogHubStack;
  #logForwarder: LogForwarder | null = null;
  #minSev: number | null | undefined;

  constructor(solo: boolean, logger: Logger) {
    this.#solo = solo;
    this.#logger = logger;
    this.#stack = new LogHubStack(resolveRuntimeDir, logger);
  }

  get stream() {
    return this.#solo ? this.#stack.stream : null;
  }

  setMinSev(minSev: number | null) {
    this.#minSev = minSev;
    this.#logForwarder?.setMinSev(minSev);
  }

  async startTransport(webRouter: WebRouter | null = null) {
    if (this.#stack.hub || this.#logForwarder) return;
    if (this.#solo) {
      this.#stack.attach();
      this.attachWeb(webRouter);
      await this.#stack.open();
      return;
    }
    // An ndjson gateway relays records, not text; the forwarder starts at the stdout level before `log.level` arrives.
    if (Logger.isNdjson) Logger.consoleOutput = false;
    this.#logForwarder = new LogForwarder((message, onSent) => process.send?.(message, undefined, undefined, onSent));
    this.attachWeb(webRouter);
  }

  //? A web router mounted after the transport started missed the floor a `log.level` or a subscriber already set.
  attachWeb(webRouter: WebRouter | null) {
    if (!webRouter) return;
    const hub = this.#stack.hub;
    if (hub) {
      hub.onFloorChange((minSev) => webRouter.setLogLevel(minSev));
      if (hub.floor !== null) webRouter.setLogLevel(hub.floor);
      webRouter.onLogRecords((records, dropped) => {
        hub.ingestMany(records);
        if (dropped) this.#logger.warn(`RSC worker dropped ${dropped} log records (ipc backpressure)`);
      });
      return;
    }
    const forwarder = this.#logForwarder;
    if (!forwarder) return;
    if (this.#minSev !== undefined) webRouter.setLogLevel(this.#minSev);
    webRouter.onLogRecords((records, dropped) => forwarder.pushMany(records, dropped));
  }

  startFileLogging(role: string) {
    if (this.#solo) this.#stack.startFileLogging(role);
  }

  async stop() {
    await this.#stack.stop();
    await this.#logForwarder?.close();
    this.#logForwarder = null;
  }
}
