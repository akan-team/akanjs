import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net, { type AddressInfo, type Socket } from "node:net";

/**
 * `gone` closes every connection, `silent` holds a request with no answer, `badGateway` answers a proxy's own HTML
 * page, and `cut` and `stalled` send half of an answer, then close it or hold it.
 */
export type LineState = "up" | "gone" | "silent" | "badGateway" | "cut" | "stalled";

/** A line between a browser and an app's server that a test breaks as a phone's or a proxy's does. */
export class BadLine {
  state: LineState = "up";
  readonly seen: { path: string; state: LineState }[] = [];
  readonly #server: http.Server;
  readonly #sockets = new Set<Socket>();

  private constructor(private readonly target: URL) {
    this.#server = http.createServer((req, res) => this.#relay(req, res));
    this.#server.on("connection", (socket) => {
      this.#sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => this.#sockets.delete(socket));
    });
    this.#server.on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => this.#pipe(req, socket, head));
  }

  static async to(target: string): Promise<BadLine> {
    const line = new BadLine(new URL(target));
    await new Promise<void>((resolve) => line.#server.listen(0, "127.0.0.1", resolve));
    return line;
  }

  get origin() {
    return `http://localhost:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Breaks or mends the line; what is open when it goes is closed with it. */
  turn(state: LineState) {
    this.state = state;
    if (state === "gone") for (const socket of this.#sockets) socket.destroy();
  }

  countOf(path: string) {
    return this.seen.filter((request) => request.path === path).length;
  }

  async close() {
    for (const socket of this.#sockets) socket.destroy();
    await new Promise((resolve) => this.#server.close(resolve));
  }

  #relay(req: IncomingMessage, res: ServerResponse) {
    const { state } = this;
    const path = (req.url ?? "/").split("?")[0];
    this.seen.push({ path, state });
    if (state === "gone") return void req.socket.destroy();
    if (state === "silent") return;
    if (state === "badGateway") {
      res.writeHead(502, { "content-type": "text/html" });
      return void res.end("<html><body><h1>502 Bad Gateway</h1></body></html>");
    }
    const { hostname, port } = this.target;
    const headers = { ...req.headers, "accept-encoding": "identity" };
    const upstream = http.request({ hostname, port, path: req.url, method: req.method, headers }, (answer) => {
      if (state === "up") {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      answer.on("data", (chunk: Buffer) => chunks.push(chunk));
      answer.on("end", () => {
        const body = Buffer.concat(chunks);
        const { "content-length": _length, ...rest } = answer.headers;
        res.writeHead(answer.statusCode ?? 502, { ...rest, "transfer-encoding": "chunked" });
        res.write(body.subarray(0, BadLine.#cutOf(body)), () => {
          if (state === "cut") setTimeout(() => req.socket.destroy(), 20);
        });
      });
    });
    upstream.on("error", () => req.socket.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  }

  //? Past the last whole Flight row but one, so the page's shell is in and what it streams is not.
  static #cutOf(body: Buffer) {
    const lastRow = body.lastIndexOf(10, body.byteLength - 2);
    return lastRow > 0 ? lastRow + 1 : Math.floor(body.byteLength / 2);
  }

  #pipe(req: IncomingMessage, socket: Socket, head: Buffer) {
    if (this.state !== "up") return void socket.destroy();
    const upstream = net.connect(Number(this.target.port), this.target.hostname, () => {
      const lines = Object.entries(req.headers).map(([name, value]) => `${name}: ${String(value)}`);
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  }
}
