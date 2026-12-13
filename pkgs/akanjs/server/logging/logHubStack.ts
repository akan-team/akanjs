import type { Logger } from "akanjs/common";
import { HubFileSink } from "./hubFileSink";
import { LogControlSocket } from "./logControlSocket";
import { LogHub } from "./logHub";
import { LogStreamRoute } from "./logStreamRoute";
import { RotatingLogWriter } from "./rotatingLogWriter";

export class LogHubStack {
  readonly #runtimeDir: () => string;
  readonly #logger: Logger;
  #hub: LogHub | null = null;
  #control: LogControlSocket | null = null;
  #stream: LogStreamRoute | null = null;
  #writer: RotatingLogWriter | null = null;
  #detachFileLog: (() => void) | null = null;

  constructor(runtimeDir: () => string, logger: Logger) {
    this.#runtimeDir = runtimeDir;
    this.#logger = logger;
  }

  get hub() {
    return this.#hub;
  }

  get writer() {
    return this.#writer;
  }

  get stream() {
    this.#stream ??= LogStreamRoute.fromEnv(() => this.#hub);
    return this.#stream;
  }

  attach(): LogHub {
    this.#hub ??= LogHub.attach();
    return this.#hub;
  }

  async open(): Promise<LogHub> {
    const hub = this.attach();
    this.#control ??= await LogControlSocket.open(hub, this.#runtimeDir(), this.#logger);
    return hub;
  }

  startFileLogging(role: string) {
    if (this.#writer) return;
    this.#writer = RotatingLogWriter.fromRuntimeDir(this.#runtimeDir());
    if (this.#writer) this.#detachFileLog = HubFileSink.attach(this.#writer, this.#hub, role);
  }

  async stop() {
    await this.#control?.stop();
    this.#control = null;
    this.#stream = null;
    this.#hub?.close();
    this.#hub = null;
    this.#detachFileLog?.();
    this.#detachFileLog = null;
    const writer = this.#writer;
    this.#writer = null;
    await writer?.close();
  }
}
