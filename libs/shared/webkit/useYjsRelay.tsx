"use client";
import { useEffect, useMemo, useState } from "react";
import type * as Y from "yjs";

import { type ProviderFactory, type UserState, type Yjs, YjsRelayProvider } from "./yjsRelayProvider";
import { YjsRelayRoom, type YjsRelayTransport } from "./yjsRelayRoom";

export interface YjsRelay {
  ready: boolean;
  /** The join did not come back. The caller should fall back to a plain editor rather than show nothing. */
  failed: boolean;
  seed: boolean;
  /**
   * Whether this client is the one that writes the document back as plain content.
   *
   * Every editor's `onChange` fires for remote edits too, so without a lease N editors would each save the
   * same body N times. The lowest yjs client id holds it — the standard convention, and one that needs no
   * server: when that client leaves, the next lowest takes over on its own.
   */
  isLeader: boolean;
  /** Null until the room is joined, since yjs is downloaded beside the join rather than with the page. */
  providerFactory: ProviderFactory | null;
  /** Peers currently on this document, by their yjs client id. */
  peers: UserState[];
  /**
   * The shared document, once its provider has connected and applied the room's state.
   *
   * A caller that keeps a field outside the editor body — a title, an icon — puts it in a sibling type here
   * instead of round-tripping through the server: the relay already carries the whole document, so the field
   * merges with the same rules as the body and needs no debounce.
   */
  doc: Y.Doc | null;
}

/**
 * Joins a document's relay room and hands back what `CollaborationPlugin` needs.
 *
 * `seed` has to be known before the plugin mounts — it decides `shouldBootstrap`, and exactly one client
 * per document may say yes — so the join happens here rather than inside the provider's `connect`.
 */
export const useYjsRelay = (id: string, transport: YjsRelayTransport, enabled = true): YjsRelay => {
  const [joined, setJoined] = useState<{
    id: string;
    state: string;
    seed: boolean;
    room: YjsRelayRoom;
    yjs: Yjs;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [peers, setPeers] = useState<UserState[]>([]);
  const [isLeader, setIsLeader] = useState(true);
  const [doc, setDoc] = useState<Y.Doc | null>(null);

  useEffect(() => {
    if (!enabled || !id) return;
    let cancelled = false;
    const room = new YjsRelayRoom(id, transport);
    void (async () => {
      try {
        const [{ state, seed }, yjs] = await Promise.all([room.join(), import("yjs")]);
        if (!cancelled) setJoined({ id, state, seed, room, yjs });
      } catch {
        room.close();
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      room.close();
      setJoined(null);
      setFailed(false);
      setDoc(null);
    };
  }, [id, enabled]);

  const providerFactory = useMemo<ProviderFactory | null>(() => {
    if (!joined) return null;
    const { yjs } = joined;
    return (docId, docMap) => {
      const sharedDoc = docMap.get(docId) ?? new yjs.Doc();
      docMap.set(docId, sharedDoc);
      const ownJoin = joined.id === docId ? joined : null;
      const room = ownJoin?.room ?? new YjsRelayRoom(docId, transport);
      const provider = new YjsRelayProvider(yjs, sharedDoc, docId, transport, room, ownJoin?.state ?? "");
      // Handed out only once synced: a write before connect() reaches no update listener, and yjs parks every
      // later update of this client behind that gap — on the server and on every peer.
      provider.on("sync", () => {
        setDoc(sharedDoc);
      });
      provider.awareness.on("update", () => {
        setPeers([...provider.awareness.getStates().values()]);
        setIsLeader(provider.peerIds().every((peerId) => provider.clientId < peerId));
      });
      return provider;
    };
  }, [joined]);

  return {
    ready: !!joined && joined.id === id,
    failed,
    seed: joined?.seed ?? false,
    isLeader,
    providerFactory,
    peers,
    doc,
  };
};
