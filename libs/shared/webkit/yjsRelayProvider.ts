import type { CollaborationPlugin } from "@lexical/react/LexicalCollaborationPlugin";
import { YJS_DOC_FRAME, YJS_PRESENCE_FRAME, yjsFrameOf } from "@libs/shared/common";
import { Logger } from "akanjs/common";
import type { ComponentProps } from "react";
import type * as Y from "yjs";

import type { YjsRelayRoom, YjsRelayTransport } from "./yjsRelayRoom";

export type ProviderFactory = ComponentProps<typeof CollaborationPlugin>["providerFactory"];
type ProviderAwareness = ReturnType<ProviderFactory>["awareness"];
export type UserState = NonNullable<ReturnType<ProviderAwareness["getLocalState"]>>;
export type Yjs = typeof Y;

/**
 * A `@lexical/yjs` provider over an akan websocket room.
 *
 * The interface a Lexical collaboration provider has to satisfy is small — connect/disconnect, four event
 * kinds, and six awareness methods — and akan's own socket already carries the guards, the Redis fan-out
 * across replicas, and the resubscribe on reconnect. Running `y-websocket` beside it would mean a second
 * port, a second deployment and a second implementation of who may edit this page.
 *
 * Awareness is JSON rather than the `y-protocols` encoding: both ends of this wire are this class, and the
 * saving does not pay for another dependency. Presence expires on a timeout, since a closed tab has no
 * reliable way to say goodbye.
 */
export class YjsRelayProvider {
  /** A frame this client sent comes back from its own room; yjs is idempotent but the bandwidth is not free. */
  static readonly #remoteOrigin = "akan-relay";
  /** Updates are batched because every message frame re-runs the endpoint's guards. */
  static readonly #updateBatchMs = 200;
  static readonly #presenceThrottleMs = 200;
  static readonly #heartbeatMs = 10_000;
  /** A peer that has not spoken for this long is gone: a closed tab sends no goodbye a browser can rely on. */
  static readonly #peerTimeoutMs = 30_000;
  static readonly #logger = new Logger("YjsRelayProvider");

  /** Heartbeats a catch-up that found no answer is asked again on, before a page the server refuses is left alone. */
  static readonly #catchUpTries = 6;

  readonly awareness: ProviderAwareness;
  readonly #yjs: Yjs;
  readonly #doc: Y.Doc;
  readonly #id: string;
  readonly #transport: YjsRelayTransport;
  readonly #room: YjsRelayRoom;
  readonly #initialState: string;
  readonly #handlers = new Map<string, Set<(payload: never) => void>>();
  readonly #awarenessHandlers = new Set<() => void>();
  readonly #states = new Map<number, UserState>();
  readonly #seenAt = new Map<number, number>();
  #localState: UserState | null = null;
  #pending: Uint8Array[] = [];
  #batchTimer: ReturnType<typeof setTimeout> | null = null;
  #presenceTimer: ReturnType<typeof setTimeout> | null = null;
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #connected = false;
  #changedLocally = false;
  #hasWritten = false;
  #repairedTo: Uint8Array | undefined = undefined;
  #catchUpTriesLeft = 0;
  #isCatchingUp = false;

  constructor(
    yjs: Yjs,
    doc: Y.Doc,
    id: string,
    transport: YjsRelayTransport,
    room: YjsRelayRoom,
    initialState: string,
  ) {
    this.#yjs = yjs;
    this.#doc = doc;
    this.#id = id;
    this.#transport = transport;
    this.#room = room;
    this.#initialState = initialState;
    this.awareness = {
      getLocalState: () => this.#localState,
      getStates: () => new Map(this.#states),
      on: (_type, cb) => this.#awarenessHandlers.add(cb),
      off: (_type, cb) => this.#awarenessHandlers.delete(cb),
      setLocalState: (state) => {
        this.#localState = state;
        this.#announce();
      },
      setLocalStateField: (field, value) => {
        this.#localState = { ...this.#localState, [field]: value } as UserState;
        this.#announce();
      },
    };
  }

  static #decodeBase64(state: string) {
    const binary = atob(state);
    const bytes = new Uint8Array(binary.length);
    for (let idx = 0; idx < binary.length; idx += 1) bytes[idx] = binary.charCodeAt(idx);
    return bytes;
  }

  on(type: string, cb: (payload: never) => void) {
    const handlers = this.#handlers.get(type) ?? new Set();
    handlers.add(cb);
    this.#handlers.set(type, handlers);
  }

  off(type: string, cb: (payload: never) => void) {
    this.#handlers.get(type)?.delete(cb);
  }

  connect() {
    if (this.#connected) return;
    this.#connected = true;
    this.#doc.on("update", this.#onLocalUpdate);
    // Apply what the server holds before announcing the sync: `CollaborationPlugin` bootstraps only when
    // the root is still empty at that moment, so a document with stored state skips it on its own.
    if (this.#initialState) this.#apply(YjsRelayProvider.#decodeBase64(this.#initialState));
    this.#repairedTo = this.#yjs.encodeStateVector(this.#doc);
    this.#emit("status", { status: "connected" });
    this.#emit("sync", true);
    // Held frames land after the sync: a peer's edit applied first could make a seeder skip its bootstrap.
    this.#room.attach(
      (frame) => {
        this.#receive(frame);
      },
      () => {
        this.#catchUpTriesLeft = YjsRelayProvider.#catchUpTries;
        void this.#catchUp();
      },
    );
    // `CollaborationPlugin` sets the local state before it connects, when there was no room to send it to.
    if (this.#localState) this.#publishAwareness();
    this.#heartbeat = setInterval(() => {
      this.#expirePeers();
      if (this.#localState) this.#publishAwareness();
      this.#repair();
      void this.#catchUp();
    }, YjsRelayProvider.#heartbeatMs);
  }

  get clientId() {
    return this.#doc.clientID;
  }

  peerIds() {
    return [...this.#states.keys()];
  }

  disconnect() {
    if (!this.#connected) return;
    this.#flush();
    // The whole state on the way out: a flush that lost a read-modify-write race is repaired by this,
    // and the last editor leaving is exactly when an unrepaired one would be lost for good.
    this.#send(yjsFrameOf(YJS_DOC_FRAME, this.#yjs.encodeStateAsUpdate(this.#doc)));
    // The goodbye goes out while the room is still open: sent after, it is dropped, and the peers keep
    // counting this client — and waiting on it as the leader — until its presence times out.
    this.#localState = null;
    this.#publishAwareness();
    this.#connected = false;
    this.#doc.off("update", this.#onLocalUpdate);
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#room.close();
    this.#emit("status", { status: "disconnected" });
  }

  #onLocalUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === YjsRelayProvider.#remoteOrigin) return;
    this.#changedLocally = true;
    this.#hasWritten = true;
    this.#pending.push(update);
    if (this.#batchTimer) return;
    this.#batchTimer = setTimeout(() => {
      this.#flush();
    }, YjsRelayProvider.#updateBatchMs);
  };

  #flush() {
    if (this.#batchTimer) clearTimeout(this.#batchTimer);
    this.#batchTimer = null;
    if (!this.#pending.length) return;
    const pending = this.#pending;
    this.#pending = [];
    this.#send(yjsFrameOf(YJS_DOC_FRAME, pending.length === 1 ? pending[0] : this.#yjs.mergeUpdates(pending)));
  }

  // Everything this document gained since the last repair, sent only by a client that changed it: that also
  // re-sends a flush in between that lost the server's read-modify-write race, which is what this is for.
  #repair() {
    if (!this.#changedLocally) return;
    this.#changedLocally = false;
    this.#send(yjsFrameOf(YJS_DOC_FRAME, this.#yjs.encodeStateAsUpdate(this.#doc, this.#repairedTo)));
    this.#repairedTo = this.#yjs.encodeStateVector(this.#doc);
  }

  // Both ways: what the room relayed while the socket was away is gone from it, and so is what this client typed past
  // the messages a closed socket keeps. The answer to give is whatever the stored document lacks.
  async #catchUp() {
    if (this.#isCatchingUp || !this.#catchUpTriesLeft || !this.#connected) return;
    this.#isCatchingUp = true;
    const triesLeft = this.#catchUpTriesLeft - 1;
    this.#catchUpTriesLeft = 0;
    try {
      const { state, seed } = await this.#transport.join(this.#id);
      if (!this.#connected) return;
      const stored = state ? YjsRelayProvider.#decodeBase64(state) : null;
      if (stored) this.#apply(stored);
      if (!seed && !this.#hasWritten) return;
      const known = stored ? this.#yjs.encodeStateVectorFromUpdate(stored) : undefined;
      this.#send(yjsFrameOf(YJS_DOC_FRAME, this.#yjs.encodeStateAsUpdate(this.#doc, known)));
    } catch (error) {
      this.#catchUpTriesLeft ||= triesLeft;
      YjsRelayProvider.#logger.warn(`Could not read what the room missed: ${error}`);
    } finally {
      this.#isCatchingUp = false;
    }
  }

  #send(frame: Uint8Array) {
    if (!this.#connected) return;
    this.#transport.push(this.#id, frame);
  }

  #receive(frame: Uint8Array) {
    if (!frame.length) return;
    const payload = frame.subarray(1);
    if (frame[0] === YJS_DOC_FRAME) this.#apply(payload);
    else if (frame[0] === YJS_PRESENCE_FRAME) this.#receiveAwareness(payload);
  }

  // A peer's frame is input like any other, and one that does not decode must cost that frame, not the room.
  #apply(update: Uint8Array) {
    try {
      // The remote origin keeps this out of #onLocalUpdate, so a received frame is never echoed back upstream.
      this.#yjs.applyUpdate(this.#doc, update, YjsRelayProvider.#remoteOrigin);
    } catch (error) {
      YjsRelayProvider.#logger.warn(`Dropped a document frame that does not apply: ${error}`);
    }
  }

  #receiveAwareness(payload: Uint8Array) {
    let parsed: { clientId?: number; state?: UserState | null };
    try {
      parsed = JSON.parse(new TextDecoder().decode(payload)) as typeof parsed;
    } catch {
      return;
    }
    const clientId = parsed.clientId;
    if (typeof clientId !== "number" || clientId === this.#doc.clientID) return;
    if (parsed.state && typeof parsed.state === "object") {
      const joined = !this.#states.has(clientId);
      this.#states.set(clientId, parsed.state);
      this.#seenAt.set(clientId, Date.now());
      // A newcomer counts the room — and picks the leader — from what it hears, so it hears from us now.
      if (joined && this.#localState) this.#announce();
    } else {
      this.#states.delete(clientId);
      this.#seenAt.delete(clientId);
    }
    this.#notifyAwareness();
  }

  // A cursor moves with every keystroke, so the latest position goes out on a trailing timer. A goodbye never waits.
  #announce() {
    if (!this.#localState) {
      if (this.#presenceTimer) clearTimeout(this.#presenceTimer);
      this.#presenceTimer = null;
      this.#publishAwareness();
      return;
    }
    if (this.#presenceTimer) return;
    this.#presenceTimer = setTimeout(() => {
      this.#presenceTimer = null;
      this.#publishAwareness();
    }, YjsRelayProvider.#presenceThrottleMs);
  }

  #publishAwareness() {
    const payload = new TextEncoder().encode(JSON.stringify({ clientId: this.#doc.clientID, state: this.#localState }));
    this.#send(yjsFrameOf(YJS_PRESENCE_FRAME, payload));
    this.#notifyAwareness();
  }

  #expirePeers() {
    const cutoff = Date.now() - YjsRelayProvider.#peerTimeoutMs;
    let dropped = false;
    for (const [clientId, seenAt] of this.#seenAt) {
      if (seenAt >= cutoff) continue;
      this.#seenAt.delete(clientId);
      this.#states.delete(clientId);
      dropped = true;
    }
    if (dropped) this.#notifyAwareness();
  }

  #notifyAwareness() {
    for (const handler of this.#awarenessHandlers) handler();
  }

  #emit(type: string, payload: unknown) {
    for (const handler of this.#handlers.get(type) ?? []) (handler as (value: unknown) => void)(payload);
  }
}
