import { AnsweredFailure } from "../../../common/answeredFailure";
import type { HmrClientKind, HmrClientReport } from "../../hmrProtocol";
import { hmrHost } from "./hmrHost";

interface ReportedError {
  name?: unknown;
  message?: unknown;
  stack?: unknown;
}

export class HmrClientReports {
  static readonly #maxReports = 50;
  static readonly #maxQueued = 20;
  readonly #client: HmrClientKind;
  readonly #target = new URLSearchParams(location.search).get("akanMobileTarget");
  readonly #queue: HmrClientReport[] = [];
  readonly #reported = new Set<string>();
  #heard = false;
  #socket: WebSocket | null = null;

  constructor(client: HmrClientKind) {
    this.#client = client;
  }

  // A headless WebView never receives an uncaught error, so the dev server log is where an agent reads one.
  listen() {
    const host = hmrHost();
    host.addEventListener("error", (event) => this.report("error", event.error, event.message));
    host.addEventListener("unhandledrejection", (event) => {
      if (!AnsweredFailure.is(event.reason)) this.report("rejection", event.reason);
    });
  }

  //* Not on open: the gateway takes the socket before its upstream answers, and closes it when that fails.
  heard(socket: WebSocket) {
    this.#heard = true;
    this.#socket = socket;
    this.#flush();
  }

  lost() {
    this.#heard = false;
    this.#socket = null;
  }

  report(kind: HmrClientReport["kind"], error: unknown, fallback?: unknown) {
    const reported = (error ?? undefined) as ReportedError | undefined;
    const message =
      reported && typeof reported.message === "string"
        ? reported.message
        : String(fallback === undefined ? error : fallback);
    const stack = reported && typeof reported.stack === "string" ? reported.stack : "";
    const key = `${kind}|${message}|${stack.slice(0, 300)}`;
    if (this.#reported.has(key) || this.#reported.size >= HmrClientReports.#maxReports) return;
    this.#reported.add(key);
    const native = hmrHost().__AKAN_NATIVE__;
    const name = reported?.name;
    this.#queue.push({
      type: "client-report",
      kind,
      message: (name && message.indexOf(String(name)) !== 0 ? `${String(name)}: ` : "") + message,
      stack,
      href: location.pathname + location.search,
      client: this.#client,
      platform: native && typeof native.platform === "string" ? native.platform : "web",
      target: this.#target || undefined,
    });
    if (this.#queue.length > HmrClientReports.#maxQueued) this.#queue.shift();
    this.#flush();
  }

  #flush() {
    const socket = this.#socket;
    while (this.#heard && this.#queue.length && socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify(this.#queue.shift()));
      } catch {
        return;
      }
    }
  }
}
