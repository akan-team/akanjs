import type { Side } from "./Side";

/** A page's socket on one side, and what came over it. */
export class SideSocket {
  readonly heard: unknown[] = [];
  closedWith: number | null = null;
  readonly #socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", ({ data }) => {
      const frame = typeof data === "string" ? (JSON.parse(data) as { type?: string; data?: unknown }) : null;
      if (frame?.type === "publish" || frame?.data) this.heard.push(frame.data);
    });
    socket.addEventListener("close", ({ code }) => {
      this.closedWith = code;
    });
  }

  static async open(side: Side, { cookie = "" } = {}) {
    const headers = { cookie, origin: side.origin };
    const socket = new WebSocket(`${side.origin.replace("http", "ws")}/api/ws`, { headers } as never);
    const opened = new SideSocket(socket);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("close", ({ code }) => reject(new Error(`the ${side.name} side closed with ${code}`)));
    });
    return opened;
  }

  listen(key: string, data: unknown[]) {
    this.#socket.send(JSON.stringify({ key, data, subscribe: true }));
  }

  close() {
    this.#socket.close();
  }
}
