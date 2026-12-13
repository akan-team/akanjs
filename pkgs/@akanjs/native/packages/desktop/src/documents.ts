import { AkanNativeError } from "../../core/src/index.ts";
import { admitDocument } from "../../core/src/kernel.ts";
import {
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
  CANCEL,
  type CancelReason,
  errorResponse,
  LISTEN,
  type ListenArgs,
  okResponse,
} from "../../core/src/protocol.ts";
import type { DispatcherOptions, HostServices } from "./dispatcher.ts";
import type { DesktopContext, DesktopPlugin, DocumentInfo, DocumentScope, EmitTarget } from "./plugin.ts";

/**
 * A document's request ids (bridge v1.1 `once`): each is accepted once. The page numbers its
 * requests upward, but they arrive over HTTP and can overtake each other, so the recent ids are
 * kept in a set and older ones are covered by a floor.
 */
export class CallIds {
  private floor = -Infinity;
  private readonly seen = new Set<number>();

  /** Whether the id was received (or is older than what is remembered). */
  has(id: number): boolean {
    return id <= this.floor || this.seen.has(id);
  }

  accept(id: number): boolean {
    if (id <= this.floor || this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 1024) {
      const oldest = [...this.seen].sort((a, b) => a - b).slice(0, 512);
      for (const old of oldest) this.seen.delete(old);
      this.floor = oldest[oldest.length - 1]!;
    }
    return true;
  }
}

/** One page load of a window (bridge v1.1 `doc`): the numbering of what it is sent, and its calls. */
export interface PageDocument {
  /**
   * "" while a window's requests carry no document (v1 callers such as tests): nothing is numbered
   * or refused. Once a document with an id is current, requests without one are refused.
   */
  id: string;
  seq: number;
  ids: CallIds;
  /** Calls still running (v1.1 `cancel`). */
  running: Map<number, RunningCall>;
  /**
   * Cancels that came before their call: requests travel over separate HTTP requests and can
   * overtake each other. The call is answered at once when it arrives. A few are kept.
   */
  cancelledEarly: Map<number, CancelReason>;
  window: number;
  /** Set when it ends: owning a resource then closes it at once, and nothing else runs twice. */
  ended: boolean;
  /** What the document's calls own (ctx.document.own), closed last first when it ends. */
  resources: { dispose(): unknown }[];
  /** The plugins' view of it. */
  scope: DocumentScope;
  /**
   * Coalescing events not sent yet, in order. A newer one replaces the last entry when that is the
   * same event; any other message for the document sends them first, so order holds.
   */
  outbox: { key: string; message: BridgeEvent }[];
  outboxTimer: ReturnType<typeof setTimeout> | null;
}

/** A call in progress: its plugin sees `signal`, and `finish` answers the page now. */
interface RunningCall {
  name: string;
  controller: AbortController;
  finish(response: BridgeResponse): void;
}

/** "plugin.event" → subscribed windows (window → $listen count) and the source's stop. */
export type EventSources = Map<string, { windows: Map<number, number>; stop: () => void }>;

/** Bridge v1.1: each window's current document, and the ones that ended; and the event sources. */
export interface PageTables {
  documents: Map<number, PageDocument>;
  ended: Map<number, string[]>;
  /** Entries, not functions: the same function may be added twice. */
  documentListeners: Set<{ fn: (doc: DocumentInfo) => void }>;
  sources: EventSources;
}

export const pageTables = (): PageTables => ({
  documents: new Map(),
  ended: new Map(),
  documentListeners: new Set(),
  sources: new Map(),
});

/** What a cancelled call answers: CANCELLED, or TIMEOUT when the page's signal was a timeout. */
export function cancelled(id: number, reason: CancelReason | "ended"): BridgeResponse {
  if (reason === "timeout") return errorResponse(id, "TIMEOUT", "the page's time limit for this call ran out");
  return errorResponse(
    id,
    "CANCELLED",
    reason === "ended" ? "the page that made this call is gone" : "cancelled by the page",
  );
}

/** Ended documents remembered per window, so their late calls are refused. */
const ENDED_KEPT = 16;

/**
 * How long a coalescing event (manifest `coalesce`, architecture review stage 4) waits for a newer one
 * before it is sent: about 10 per second at most.
 */
export const COALESCE_MS = 100;

/** Only the plugin's own members: "constructor" or "toString" must not reach Object.prototype. */
export function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Runs a disposer; an async one's failure is logged, not thrown. */
function disposeNow(dispose: () => unknown, where: string): void {
  const result = dispose();
  if (result instanceof Promise)
    result.catch((error: unknown) => console.error(`[akan-native] ${where}: closing a resource failed`, error));
}

function newDocument(window: number, id: string): PageDocument {
  const doc: PageDocument = {
    id,
    seq: 0,
    ids: new CallIds(),
    running: new Map(),
    cancelledEarly: new Map(),
    window,
    ended: false,
    resources: [],
    scope: undefined!,
    outbox: [],
    outboxTimer: null,
  };
  doc.scope = {
    id,
    window,
    get ended() {
      return doc.ended;
    },
    own(dispose) {
      if (doc.ended) {
        disposeNow(dispose, `window ${window}`);
        return () => {};
      }
      const entry = { dispose };
      doc.resources.push(entry);
      return () => {
        const at = doc.resources.indexOf(entry);
        if (at >= 0) doc.resources.splice(at, 1);
      };
    },
  };
  return doc;
}

/** Ends a running call: its plugin's signal fires and the page gets the answer at once. */
function cancelCall(doc: PageDocument, id: number, reason: CancelReason | "ended"): boolean {
  const call = doc.running.get(id);
  if (!call) return false;
  doc.running.delete(id);
  const response = cancelled(id, reason);
  try {
    call.controller.abort(AkanNativeError.fromBody(response.ok ? undefined : response.error));
  } catch (error) {
    console.error(`[akan-native] ${call.name}: an abort listener threw`, error);
  }
  call.finish(response);
  return true;
}

/** $bridge operations: follow-ups on what this document's own calls handed out (no ACL entry). */
export function bridgeOp(services: HostServices, req: BridgeRequest, doc: PageDocument): BridgeResponse {
  const args = req.args as { id?: number; reason?: CancelReason; url?: string };
  if (req.method === CANCEL) {
    const id = args.id!;
    const reason = args.reason ?? "abort";
    if (cancelCall(doc, id, reason)) return okResponse(req.id, { cancelled: true });
    // Not received yet (the cancel overtook it): answer it at once when it comes.
    if (doc.id && !doc.ids.has(id)) {
      doc.cancelledEarly.set(id, reason);
      if (doc.cancelledEarly.size > 64) doc.cancelledEarly.delete(doc.cancelledEarly.keys().next().value!);
    }
    return okResponse(req.id, { cancelled: false });
  }
  return okResponse(req.id, { released: services.releaseFile?.(args.url!) ?? false });
}

export function stopSource(sources: EventSources, key: string): void {
  const source = sources.get(key);
  if (!source) return;
  sources.delete(key);
  try {
    source.stop();
  } catch (error) {
    console.error("[akan-native] stopping an event source failed", error);
  }
}

export interface PageEvents {
  deliver(plugin: string, event: string, data: unknown, target?: EmitTarget): number[];
  subscribe(plugin: DesktopPlugin, req: BridgeRequest, window: number): BridgeResponse;
}

export function pageEvents(
  { sources }: PageTables,
  services: HostServices,
  context: (plugin: DesktopPlugin) => DesktopContext,
  emitTo: (window: number, plugin: string, event: string, data?: unknown) => void,
): PageEvents {
  const deliver = (plugin: string, event: string, data: unknown, target?: EmitTarget): number[] => {
    const subscribed = [...(sources.get(`${plugin}.${event}`)?.windows.keys() ?? [])];
    let windows: number[];
    if (target === "focused") {
      const first = (services.focusOrder?.() ?? []).find((w) => subscribed.includes(w)) ?? Math.min(...subscribed);
      windows = subscribed.length ? [first] : [];
    } else windows = target ? subscribed.filter((w) => w === target.window) : subscribed;
    for (const window of windows) emitTo(window, plugin, event, data);
    return windows;
  };

  const subscribe = (plugin: DesktopPlugin, req: BridgeRequest, window: number): BridgeResponse => {
    const { event } = req.args as ListenArgs;
    const start = own(plugin.events, event);
    if (!start) return errorResponse(req.id, "NOT_FOUND", `unknown event ${plugin.id}.${event}`);
    const key = `${plugin.id}.${event}`;
    const source = sources.get(key);
    if (req.method === LISTEN) {
      if (source) source.windows.set(window, (source.windows.get(window) ?? 0) + 1);
      else {
        // Registered before start: a source may emit right away.
        const entry = { windows: new Map([[window, 1]]), stop: () => {} };
        sources.set(key, entry);
        try {
          entry.stop = start(
            (data: unknown, target?: EmitTarget) => deliver(plugin.id, event, data, target),
            context(plugin),
          );
        } catch (error) {
          sources.delete(key); // not listening: the next $listen starts it again
          throw error;
        }
      }
    } else if (source) {
      const count = (source.windows.get(window) ?? 0) - 1;
      if (count > 0) source.windows.set(window, count);
      else source.windows.delete(window);
      if (source.windows.size === 0) stopSource(sources, key);
    }
    return okResponse(req.id);
  };
  return { deliver, subscribe };
}

export interface PageDocuments {
  emitTo(window: number, plugin: string, event: string, data?: unknown): void;
  /** A response for the page: what waits in the outbox goes first, so the page sees them in order. */
  answer(window: number, doc: PageDocument, response: BridgeResponse): BridgeResponse;
  enter(window: number, id: string | undefined): PageDocument | "ended" | "no-doc";
  endDocument(window: number): void;
}

export function pageDocuments(
  { documents, ended, documentListeners, sources }: PageTables,
  plugins: DesktopPlugin[],
  services: HostServices,
  options: DispatcherOptions,
  context: (plugin: DesktopPlugin) => DesktopContext,
): PageDocuments {
  /** Numbers a message for its document, if that document is still the window's current one. */
  const stamp = <M extends BridgeResponse | BridgeEvent>(window: number, doc: PageDocument, message: M): M =>
    !doc.id
      ? message
      : documents.get(window) === doc
        ? { ...message, doc: doc.id, seq: ++doc.seq }
        : { ...message, doc: doc.id };

  // "plugin.event" of the events whose payload is a snapshot (boot.json plugins[].coalesce).
  const coalescing = new Set<string>(["$host.tick"]);
  for (const [id, decl] of Object.entries(options.declarations ?? {})) {
    const list = (decl as { coalesce?: unknown } | null)?.coalesce;
    if (Array.isArray(list)) for (const event of list) coalescing.add(`${id}.${String(event)}`);
  }

  const emitTo = (window: number, plugin: string, event: string, data?: unknown) => {
    const doc = documents.get(window);
    if (!doc) return;
    const message: BridgeEvent = data === undefined ? { v: 1, plugin, event } : { v: 1, plugin, event, data };
    const key = `${plugin}.${event}`;
    if (!coalescing.has(key)) {
      flushOutbox(window, doc);
      services.emit(window, stamp(window, doc, message));
      return;
    }
    const last = doc.outbox.at(-1);
    if (last?.key === key) last.message = message;
    else doc.outbox.push({ key, message });
    doc.outboxTimer ??= setTimeout(() => flushOutbox(window, doc), COALESCE_MS);
  };

  /** Sends the document's waiting coalesced events, in order (numbered now, when they go). */
  const flushOutbox = (window: number, doc: PageDocument) => {
    if (doc.outboxTimer) clearTimeout(doc.outboxTimer);
    doc.outboxTimer = null;
    if (!doc.outbox.length || documents.get(window) !== doc) {
      doc.outbox = [];
      return;
    }
    for (const { message } of doc.outbox.splice(0)) services.emit(window, stamp(window, doc, message));
  };

  const answer = (window: number, doc: PageDocument, response: BridgeResponse): BridgeResponse => {
    flushOutbox(window, doc);
    return stamp(window, doc, response);
  };

  /**
   * The window's document for a request (kernel admitDocument, the rule every host shares): join
   * the current one, start a new one (ending the current), or refuse: an ended document ("ended"),
   * or a request without an id while the current document has one ("no-doc").
   */
  const enter = (window: number, id: string | undefined): PageDocument | "ended" | "no-doc" => {
    const current = documents.get(window);
    const admission = admitDocument(current?.id ?? null, ended.get(window) ?? [], id ?? null);
    if (admission === "current") return current!;
    if (admission !== "new") return admission;
    endDocument(window);
    const doc = newDocument(window, id ?? "");
    documents.set(window, doc);
    return doc;
  };

  /**
   * A window's page is gone (reloaded, navigated, window destroyed, renderer died). In this order,
   * each step guarded so that one failure does not skip the rest (only the first is logged in
   * full): its calls end (their signals fire), its subscriptions go (sources nobody else listens to
   * stop), what it owns is closed last first, then the plugins' onDocumentEnd hooks and listeners
   * run. The host does all of it; the page is not asked. Calling it again does nothing.
   */
  const endDocument = (window: number) => {
    const doc = documents.get(window);
    if (!doc || doc.ended) return;
    doc.ended = true;
    documents.delete(window);
    if (doc.outboxTimer) clearTimeout(doc.outboxTimer);
    doc.outbox = [];
    if (doc.id) ended.set(window, [...(ended.get(window) ?? []), doc.id].slice(-ENDED_KEPT));
    let failures = 0;
    const step = (what: string, fn: () => void) => {
      try {
        fn();
      } catch (error) {
        if (failures++ === 0)
          console.error(`[akan-native] window ${window}: ending the page's document: ${what} failed`, error);
      }
    };
    for (const id of [...doc.running.keys()]) step(`cancelling call ${id}`, () => cancelCall(doc, id, "ended"));
    for (const [key, source] of [...sources]) {
      if (!source.windows.delete(window)) continue;
      if (source.windows.size === 0) step(`stopping ${key}`, () => stopSource(sources, key));
    }
    for (const resource of doc.resources.splice(0).reverse())
      step("closing a resource", () => disposeNow(() => resource.dispose(), `window ${window}`));
    const info: DocumentInfo = { window, id: doc.id };
    for (const plugin of plugins)
      if (plugin.onDocumentEnd) step(`${plugin.id}.onDocumentEnd`, () => plugin.onDocumentEnd!(info, context(plugin)));
    for (const listener of [...documentListeners]) step("an onDocumentEnd listener", () => listener.fn(info));
    if (failures > 1)
      console.error(
        `[akan-native] window ${window}: ${failures - 1} more steps failed while ending the page's document`,
      );
  };

  return { emitTo, answer, enter, endDocument };
}
