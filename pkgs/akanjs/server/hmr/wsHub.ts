import { Logger } from "akanjs/common";
import { ClientReport } from "../clientReport";
import type { HmrClientKind, HmrMessage } from "../hmrProtocol";

export interface HmrWsData {
  kind: "akan-hmr";
  openedAt: number;
  client?: HmrClientKind;
}

export const HMR_WS_TOPIC = "__akan_hmr";
export const HMR_CSR_WS_TOPIC = "__akan_hmr_csr";

export class HmrWsHub {
  readonly #logger = new Logger("HmrWsHub");
  readonly #conns = new Set<Bun.ServerWebSocket<HmrWsData>>();
  #publish: ((topic: string, payload: string) => void) | null = null;

  setPublisher(publish: (topic: string, payload: string) => void): void {
    this.#publish = publish;
  }

  attach(ws: Bun.ServerWebSocket<HmrWsData>): void {
    ws.subscribe(HmrWsHub.#topicOf(ws.data?.client));
    this.#conns.add(ws);
    this.#logger.verbose(`[hmr] ws connected client=${ws.data?.client ?? "ssr"} (total=${this.#conns.size})`);
  }

  detach(ws: Bun.ServerWebSocket<HmrWsData>): void {
    ws.unsubscribe(HmrWsHub.#topicOf(ws.data?.client));
    if (this.#conns.delete(ws)) this.#logger.verbose(`[hmr] ws disconnected (total=${this.#conns.size})`);
  }

  broadcast(msg: HmrMessage): void {
    const payload = JSON.stringify(msg);
    const audience = HmrWsHub.#audienceOf(msg);
    if (audience !== "csr") this.#publish?.(HMR_WS_TOPIC, payload);
    if (audience !== "ssr") this.#publish?.(HMR_CSR_WS_TOPIC, payload);
  }

  // A CSR tab renders no RSC and loads its own bundle, which its builder answers with `csr-update` when it changes.
  static #audienceOf(msg: HmrMessage): HmrClientKind | "all" {
    if (msg.type === "csr-update") return "csr";
    if (msg.type === "reload" || msg.type === "rsc-refresh" || msg.type === "ssr-update") return "ssr";
    return "all";
  }

  static #topicOf(client: HmrClientKind | undefined): string {
    return client === "csr" ? HMR_CSR_WS_TOPIC : HMR_WS_TOPIC;
  }

  handleMessage(message: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    const report = ClientReport.parse(parsed);
    if (report) {
      ClientReport.log(report);
      return;
    }
    if (!isSyncNavigationEnabled() || !isSyncNavigationMessage(parsed)) return;
    this.broadcast(parsed);
  }
}

export const isSyncNavigationEnabled = () =>
  process.env.AKAN_PUBLIC_SYNC_NAVIGATION === "true" ||
  process.env.AKAN_PUBLIC_SYNC_NAVIGATION === "1" ||
  process.env.SYNC_DOMAIN === "true" ||
  process.env.SYNC_DOMAIN === "1";

const isSyncNavigationMessage = (value: unknown): value is Extract<HmrMessage, { type: "sync-navigation" }> => {
  if (!value || typeof value !== "object") return false;
  const msg = value as Partial<Extract<HmrMessage, { type: "sync-navigation" }>>;
  if (msg.type !== "sync-navigation") return false;
  if (typeof msg.clientId !== "string" || msg.clientId.length === 0) return false;
  if (typeof msg.href !== "string" || msg.href.length === 0) return false;
  if (msg.kind === undefined) return true;
  return msg.kind === "push" || msg.kind === "replace" || msg.kind === "back" || msg.kind === "pop";
};
