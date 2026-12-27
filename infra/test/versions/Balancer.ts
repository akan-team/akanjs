import type { Side, SideName } from "./Side";

interface Bridge {
  to: WebSocket;
  waiting: (string | Uint8Array)[];
  side: SideName;
}

/** Hands each request to one of the two servers, as a load balancer does while a deploy goes round. */
export class Balancer {
  readonly #sides: Record<SideName, Side>;
  readonly #server: Bun.Server<Bridge>;
  readonly #open = new Set<Bun.ServerWebSocket<Bridge>>();
  readonly answered: { side: SideName; status: number; method: string; path: string }[] = [];
  /** Which server the next request goes to; unset, either. */
  to: SideName | null = null;
  /** Once a path is answered, the rest goes to this side: the server that answered is taken away. */
  after: { path: RegExp; to: SideName } | null = null;

  /** Which server the next request for a path goes to, wherever the others go. */
  next: { path: RegExp; to: SideName } | null = null;

  constructor(sides: Record<SideName, Side>) {
    this.#sides = sides;
    this.#server = Bun.serve<Bridge>({
      port: 0,
      idleTimeout: 0,
      fetch: async (request, server) => await this.#hand(request, server),
      websocket: {
        open: (socket) => {
          this.#open.add(socket);
          const { to, waiting } = socket.data;
          to.binaryType = "arraybuffer";
          to.addEventListener("open", () => {
            for (const message of waiting.splice(0)) to.send(message as string);
          });
          to.addEventListener("message", ({ data }) => {
            socket.send(typeof data === "string" ? data : new Uint8Array(data as ArrayBuffer));
          });
          to.addEventListener("close", ({ code, reason }) => {
            socket.close(code === 1005 || code === 1006 ? 1001 : code, reason);
          });
        },
        message: ({ data }, message) => {
          if (data.to.readyState === WebSocket.OPEN) data.to.send(message as string);
          else data.waiting.push(message as string);
        },
        close: (socket) => {
          this.#open.delete(socket);
          socket.data.to.close();
        },
      },
    });
  }

  get origin() {
    return `http://127.0.0.1:${this.#server.port}`;
  }

  #pick(pathname: string) {
    if (this.next?.path.test(pathname)) {
      const { to } = this.next;
      this.next = null;
      return to;
    }
    return this.to ?? (Math.random() < 0.5 ? "old" : "new");
  }

  async #hand(request: Request, server: Bun.Server<Bridge>) {
    const { pathname, search } = new URL(request.url);
    const side = this.#pick(pathname);
    const { origin } = this.#sides[side];
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const headers = Object.fromEntries(
        ["host", "cookie", "origin", "user-agent"].flatMap((name) => {
          const value = request.headers.get(name);
          return value ? [[name, value]] : [];
        }),
      );
      const to = new WebSocket(origin.replace("http", "ws") + pathname + search, { headers } as never);
      return server.upgrade(request, { data: { to, waiting: [], side } })
        ? undefined
        : new Response("no socket", { status: 400 });
    }
    const answer = await fetch(origin + pathname + search, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "manual",
      decompress: false,
      signal: request.signal,
    });
    if (this.after?.path.test(pathname)) {
      this.to = this.after.to;
      this.after = null;
    }
    this.answered.push({ side, status: answer.status, method: request.method, path: pathname + search });
    return new Response(answer.body, answer);
  }

  /** The sockets on one side go, as those of a server that stops. */
  drop(side: SideName) {
    for (const socket of this.#open) if (socket.data.side === side) socket.data.to.close();
  }

  async close() {
    await this.#server.stop(true);
  }
}
