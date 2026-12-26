import { until } from "akanjs/test";

interface RoomFrame {
  subscribe?: boolean;
  token?: number;
}

const askedOf = new Map<WebSocket, Set<number>>();
const frameOf = (data: unknown): RoomFrame =>
  typeof data === "string" && data.startsWith("{") ? (JSON.parse(data) as RoomFrame) : {};

globalThis.WebSocket = class extends WebSocket {
  readonly #asked = new Set<number>();

  constructor(...args: ConstructorParameters<typeof WebSocket>) {
    super(...args);
    askedOf.set(this, this.#asked);
    this.addEventListener("message", ({ data }) => this.#asked.delete(frameOf(data).token ?? 0));
    this.addEventListener("close", () => askedOf.delete(this));
  }

  override send(data: Parameters<WebSocket["send"]>[0]) {
    const { subscribe, token } = frameOf(data);
    if (subscribe && token) this.#asked.add(token);
    super.send(data);
  }
};

/** Until the server has let every room this file's clients asked for in, or refused it: what is sent before is not heard. */
export const roomsAnswered = async () =>
  await until(
    () => [...askedOf].every(([socket, asked]) => socket.readyState !== WebSocket.CONNECTING && !asked.size),
    20_000,
    10,
  );
