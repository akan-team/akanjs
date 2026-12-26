import { addressBlockOf } from "akanjs/common";

export type SocketRefusal = "websocket_limit" | "websocket_address_limit";

//? Kept by whichever process callers reach: the gateway, or a server that runs without one.
export class SocketCaps {
  readonly #total = SocketCaps.#countOf("AKAN_MAX_WEBSOCKETS");
  readonly #perAddress = SocketCaps.#countOf("AKAN_MAX_WEBSOCKETS_PER_IP");
  readonly #sockets = new Map<object, string | null>();
  readonly #byAddress = new Map<string, number>();

  static #countOf(name: string): number | null {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : null;
  }

  refusalOf(client: string | null): SocketRefusal | null {
    if (this.#total && this.#sockets.size >= this.#total) return "websocket_limit";
    const held = client ? (this.#byAddress.get(addressBlockOf(client)) ?? 0) : 0;
    return this.#perAddress && held >= this.#perAddress ? "websocket_address_limit" : null;
  }

  static answer(refusal: SocketRefusal): Response {
    const headers = { "cache-control": "no-store" };
    return refusal === "websocket_limit"
      ? new Response("Too many open websockets", { status: 503, headers })
      : new Response("Too many open websockets from this address", { status: 429, headers });
  }

  /** `data` is what the socket is upgraded with, the one object its close hands back. */
  enter(data: object, client: string | null) {
    const address = client ? addressBlockOf(client) : null;
    this.#sockets.set(data, address);
    if (address) this.#byAddress.set(address, (this.#byAddress.get(address) ?? 0) + 1);
  }

  leave(data: object) {
    const address = this.#sockets.get(data);
    this.#sockets.delete(data);
    if (!address) return;
    const left = (this.#byAddress.get(address) ?? 1) - 1;
    if (left > 0) this.#byAddress.set(address, left);
    else this.#byAddress.delete(address);
  }
}
