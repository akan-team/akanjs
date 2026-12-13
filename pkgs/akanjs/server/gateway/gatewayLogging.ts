import { Logger } from "akanjs/common";
import type { AkanChildRole } from "akanjs/service";
import { ChildOutputReader } from "../logging/childOutputReader";
import { LogHubStack } from "../logging/logHubStack";
import type { GatewayChildren } from "./gatewayChildren";
import type { GatewayConfig } from "./gatewayConfig";

export class GatewayLogging {
  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #stack: LogHubStack;

  constructor(config: GatewayConfig, children: GatewayChildren, logger: Logger) {
    this.#config = config;
    this.#children = children;
    this.#stack = new LogHubStack(() => config.runtimeDir, logger);
    this.#stack.attach();
  }

  get hub() {
    return this.#stack.hub;
  }

  get stream() {
    return this.#stack.stream;
  }

  async start() {
    const hub = this.#stack.attach();
    hub.onFloorChange((minSev) => this.#children.fanoutToAll({ type: "log.level", minSev }));
    await this.#stack.open();
    this.#stack.startFileLogging("gateway");
  }

  async stop() {
    await this.#stack.stop();
  }

  writeChildLine(idx: number, role: AkanChildRole, pid: number | null, type: "stdout" | "stderr", line: string) {
    if (Logger.isNdjson) {
      this.#stack.hub?.ingest(
        ChildOutputReader.toRecord({ type, text: line, name: "child", role, replicaIdx: idx, pid }),
      );
      return;
    }
    const prefixedLine = `[child:${idx} ${role}] [${type}] ${line}`;
    const writer = this.#stack.writer;
    if (type === "stdout" || this.#config.printChildStderr || !writer) process[type].write(prefixedLine);
    writer?.write(`${idx}-${role}`, Logger.stripAnsi(prefixedLine));
  }

  // ndjson ignores `AKAN_CHILD_STDERR`: the stack that killed a child is the one record a collector must not miss.
  writeChildStderrBlock(idx: number, role: AkanChildRole, pid: number | null, lines: string[]) {
    const text = lines.join("");
    if (GatewayLogging.#isBenignRsdwConnectionClosedBlock(text)) return;
    if (Logger.isNdjson) {
      this.#stack.hub?.ingest(
        ChildOutputReader.toRecord({ type: "stderr", text, name: "child", role, replicaIdx: idx, pid }),
      );
      return;
    }
    for (const line of lines) this.writeChildLine(idx, role, pid, "stderr", line);
  }

  static #isBenignRsdwConnectionClosedBlock(text: string): boolean {
    return (
      text.includes('reportGlobalError(weakResponse, Error("Connection closed."))') &&
      text.includes("error: Connection closed.") &&
      text.includes("react-server-dom-webpack")
    );
  }
}
