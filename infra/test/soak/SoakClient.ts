export interface CutRequest {
  /** What follows the head; it may say it is longer than what is sent. */
  body?: Uint8Array | string;
  headers?: Record<string, string>;
  host?: string;
  method?: string;
  /** Goes away this long after the request is written, or as soon as the first of the answer has come. */
  after: number | "first-bytes";
}

export type WsFrame = Record<string, unknown>;

/** What the visitors of a server do to it, the ones who leave in the middle included. */
export class SoakClient {
  static readonly #waitMs = 20_000;
  readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  async read(path: string, init: RequestInit & { expect?: number[] } = {}): Promise<string> {
    const { expect = [200], ...request } = init;
    const answer = await fetch(new URL(path, this.origin), {
      redirect: "manual",
      signal: AbortSignal.timeout(SoakClient.#waitMs),
      ...request,
    });
    const text = await answer.text();
    if (!expect.includes(answer.status)) throw new Error(`${path} answered ${answer.status}: ${text.slice(0, 300)}`);
    return text;
  }

  /** Where the answer sends its caller. */
  async redirect(path: string, init: RequestInit = {}): Promise<URL> {
    const answer = await fetch(new URL(path, this.origin), {
      redirect: "manual",
      signal: AbortSignal.timeout(SoakClient.#waitMs),
      ...init,
    });
    const text = await answer.text();
    const location = answer.headers.get("location");
    if (!location) throw new Error(`${path} answered ${answer.status} and no address: ${text.slice(0, 300)}`);
    return new URL(location, this.origin);
  }

  async page(path: string, expect?: number[], headers: Record<string, string> = {}): Promise<string> {
    return await this.read(path, { expect, headers: { accept: "text/html", ...headers } });
  }

  async post(path: string, body: unknown, init: { expect?: number[]; headers?: Record<string, string> } = {}) {
    return await this.read(path, {
      method: "POST",
      body: JSON.stringify(body),
      expect: init.expect,
      headers: { "content-type": "application/json", accept: "application/json", ...init.headers },
    });
  }

  /** By hand over TCP: `fetch` reuses a connection, and says nothing of when it gives one up. */
  async cut(path: string, { body = "", headers = {}, method = "GET", host, after }: CutRequest): Promise<void> {
    const url = new URL(path, this.origin);
    const gone = Promise.withResolvers<void>();
    const head = [
      `${method} ${url.pathname}${url.search} HTTP/1.1`,
      `Host: ${host ?? url.host}`,
      ...Object.entries({ accept: "text/html", ...headers }).map(([name, value]) => `${name}: ${value}`),
      "",
      "",
    ].join("\r\n");
    const socket = await Bun.connect({
      hostname: url.hostname,
      port: Number(url.port),
      socket: {
        data: (open) => {
          if (after === "first-bytes") open.terminate();
        },
        close: () => gone.resolve(),
        error: () => gone.resolve(),
      },
    });
    socket.write(head);
    if (body) socket.write(body);
    if (after !== "first-bytes") setTimeout(() => socket.terminate(), after);
    const late = setTimeout(() => socket.terminate(), SoakClient.#waitMs);
    await gone.promise;
    clearTimeout(late);
  }

  /** Has one websocket, which stays, send `frames` and get `answers` of them back. */
  async talk(ws: WebSocket, frames: WsFrame[], answers: number): Promise<void> {
    const answered = Promise.withResolvers<void>();
    const late = setTimeout(() => answered.reject(new Error("a frame was left unanswered")), SoakClient.#waitMs);
    let seen = 0;
    const heard = () => {
      seen += 1;
      if (seen >= answers) answered.resolve();
    };
    ws.addEventListener("message", heard);
    for (const frame of frames) ws.send(JSON.stringify(frame));
    try {
      await answered.promise;
    } finally {
      clearTimeout(late);
      ws.removeEventListener("message", heard);
    }
  }

  /** Opens a websocket, sends `frames`, waits for `answers` of them and leaves without a close frame. */
  async socket(path: string, frames: WsFrame[], answers: number, headers: Record<string, string> = {}): Promise<void> {
    const ws = new WebSocket(new URL(path, this.origin.replace(/^http/, "ws")), { headers } as never);
    const left = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<void>();
    const late = setTimeout(() => answered.reject(new Error(`${path} left a frame unanswered`)), SoakClient.#waitMs);
    let seen = 0;
    ws.onopen = () => {
      for (const frame of frames) ws.send(JSON.stringify(frame));
      if (!answers) answered.resolve();
    };
    ws.onmessage = ({ data }) => {
      const error = typeof data === "string" && (JSON.parse(data) as { error?: unknown }).error;
      if (error) answered.reject(new Error(`${path} refused a frame: ${String(data).slice(0, 300)}`));
      seen += 1;
      if (seen >= answers) answered.resolve();
    };
    ws.onerror = () => answered.reject(new Error(`no socket at ${path}`));
    ws.onclose = () => left.resolve();
    try {
      await answered.promise;
    } finally {
      clearTimeout(late);
      (ws as WebSocket & { terminate: () => void }).terminate();
    }
    await left.promise;
  }
}
