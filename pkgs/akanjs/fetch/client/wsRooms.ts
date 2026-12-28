import type { WebsocketSubscribeAck } from "akanjs/signal";
import { websocketRoomContract } from "../../common/websocketContract";

interface FiledRoom {
  /** What the page can tell of the server's id for the room; a live room's digest and what a parser fills in are not. */
  roomId: string;
  /** The room the server said it joined. Two argument lists the page tells apart can parse into one. */
  joinedAs: string | null;
  key: string;
  data: unknown[];
  token: number;
  /** An ack named the last subscribe, so the room is in `joinedAs`, and another room of the server is one it left. */
  settled: boolean;
}

export class WsRooms<Room extends FiledRoom> {
  readonly #rooms = new Map<string, Room>();

  get size() {
    return this.#rooms.size;
  }

  all(): Room[] {
    return [...this.#rooms.values()];
  }

  get(roomId: string): Room | undefined {
    return this.#rooms.get(roomId);
  }

  add(room: Room) {
    this.#rooms.set(room.roomId, room);
  }

  delete(room: Room) {
    this.#rooms.delete(room.roomId);
  }

  clear() {
    this.#rooms.clear();
  }

  in(serverRoomId: string): Room[] {
    const joined = this.all().filter(({ joinedAs }) => joinedAs === serverRoomId);
    const room = this.#rooms.get(websocketRoomContract.baseOf(serverRoomId));
    return joined.length || !room || room.settled ? joined : [room];
  }

  sentAs(token: number | undefined): Room | undefined {
    return this.all().find((room) => room.token === token);
  }

  //? A server before 4.0.1 echoes no token: its room id tells the arguments apart, and its label is the last resort.
  answeredBy({ token, roomId, requestRoomId }: WebsocketSubscribeAck): Room | undefined {
    const room = this.sentAs(token) ?? this.in(roomId)[0];
    return room ?? (token === undefined ? this.#labelled(requestRoomId) : undefined);
  }

  /** The rooms a server took back: by its own id, or by the label where it had not acked the subscribe yet. */
  takenBackAs(name: string): Room[] {
    const rooms = this.in(name);
    const room = rooms.length ? undefined : this.#labelled(name);
    return room ? [room] : rooms;
  }

  //? Of a room not joined yet, as a joined one is known by its id. Two under one label are neither named by it: taking
  //? one could hand it the other's events.
  #labelled(label: string): Room | undefined {
    const rooms = this.all().filter(
      ({ key, data, joinedAs }) =>
        joinedAs === null && websocketRoomContract.idOf(key, JSON.parse(JSON.stringify(data)) as unknown[]) === label,
    );
    return rooms.length === 1 ? rooms[0] : undefined;
  }
}
