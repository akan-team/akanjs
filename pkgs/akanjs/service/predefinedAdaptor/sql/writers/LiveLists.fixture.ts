import { FIELD_META } from "akanjs/base";
import type { DocumentQuery } from "akanjs/document";
import { LiveOrder } from "../../../liveOrder";
import { type LiveRoomTarget, LiveSyncHub } from "../../../liveSyncHub";
import type { DocumentRecord } from "../types";
import { plainOf } from "./WriterRun.fixture";
import type { WriterServer } from "./WritersTable.fixture";

interface LiveList {
  roomId: string;
  server: number;
  query: DocumentQuery;
  shown: Map<string, unknown>;
  /** It has to be read, once more if that is under way: what comes meanwhile may not be in the answer. */
  isOwed: boolean;
  isReading: boolean;
}

/** The lists a page of either server shows, each kept up by the events of its room as the client does. */
export class LiveLists {
  readonly #servers: WriterServer[];
  readonly #orders: LiveOrder[];
  readonly #lists: LiveList[];

  readonly #hearing: Promise<void>[] = [];

  private constructor(servers: WriterServer[], lists: LiveList[]) {
    this.#servers = servers;
    this.#lists = lists;
    const hubs = servers.map(() => new LiveSyncHub());
    for (const { roomId, server, query } of lists) {
      const { table, database } = servers[server].store;
      hubs[server].join({ refName: table, roomId, query, fallback: null, fields: database.doc[FIELD_META] });
    }
    this.#orders = servers.map(({ store }, server) => {
      const read = async (id: string) => await store.findOne({ id }, { withRemoved: true });
      return new LiveOrder({ hub: hubs[server], refName: store.table, read });
    });
  }

  static async open(servers: WriterServer[], queries: DocumentQuery[]) {
    const lists: LiveList[] = [];
    for (const server of servers.keys())
      for (const [idx, query] of queries.entries())
        lists.push({
          roomId: `list${idx}`,
          server,
          query,
          shown: await LiveLists.#read(servers[server], query),
          isOwed: false,
          isReading: false,
        });
    return new LiveLists(servers, lists);
  }

  /** The server that wrote tells its own lists at once and the other server in the order it wrote. */
  wrote(server: number, next: DocumentRecord, previous?: DocumentRecord) {
    this.#route(server, next, previous);
    const { store } = this.#servers[server];
    const other = 1 - server;
    const [sent, before] = [store.serialize(next), previous && store.serialize(previous)];
    const { store: there } = this.#servers[other];
    this.#route(other, there.deserialize(sent), before && there.deserialize(before));
  }

  #route(server: number, next: DocumentRecord, previous?: DocumentRecord) {
    this.#hearing.push(this.#orders[server].hear(next, previous, async (...said) => await this.#show(server, ...said)));
  }

  async #show(server: number, row: DocumentRecord, targets: LiveRoomTarget[]) {
    const id = String(row.id);
    const reading: Promise<void>[] = [];
    for (const { roomId, op, invalidate } of targets) {
      const list = this.#lists.find((each) => each.server === server && each.roomId === roomId);
      if (!list) continue;
      if (invalidate || list.isReading) reading.push(this.#readAgain(list));
      else if (op === "leave") list.shown.delete(id);
      else if ((op === "enter") !== list.shown.has(id)) list.shown.set(id, LiveLists.#plain(row));
    }
    await Promise.all(reading);
  }

  async #readAgain(list: LiveList) {
    list.isOwed = true;
    if (list.isReading) return;
    list.isReading = true;
    while (list.isOwed) {
      list.isOwed = false;
      list.shown = await LiveLists.#read(this.#servers[list.server], list.query);
    }
    list.isReading = false;
  }

  /** What a list shows that a fresh read of it does not, or the other way round. */
  async difference() {
    await Promise.all(this.#hearing);
    for (const { server, roomId, query, shown } of this.#lists) {
      const fresh = await LiveLists.#read(this.#servers[server], query);
      const said = { list: `${roomId} on server ${server}`, shown: [...shown.values()], fresh: [...fresh.values()] };
      if ([...shown.keys()].some((id) => !fresh.has(id)))
        return { what: "a live list shows a row that left it", ...said };
      if ([...fresh.keys()].some((id) => !shown.has(id)))
        return { what: "a live list lacks a row that is in it", ...said };
      if ([...shown].some(([id, row]) => !Bun.deepEquals(row, fresh.get(id))))
        return { what: "a live list shows an old value", ...said };
    }
    return null;
  }

  static async #read({ store }: WriterServer, query: DocumentQuery) {
    const docs: DocumentRecord[] = await store.find(query);
    return new Map(docs.map((doc) => [String(doc.id), LiveLists.#plain(doc)]));
  }

  static #plain(doc: DocumentRecord): unknown {
    return { ...plainOf(doc), id: String(doc.id), isRemoved: !!doc.removedAt };
  }
}
