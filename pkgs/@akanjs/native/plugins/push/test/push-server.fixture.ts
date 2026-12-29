// A server that speaks akanjs's socket protocol for the three endpoints of libs/shared's _desktopPush, in memory: what it
// answers is what the real one does (lib/_desktopPush/desktopPush.signal.test.ts).
import { createHash } from "node:crypto";

export interface Sent {
  messageId: string;
  title?: string;
  subtitle?: string;
  body?: string;
  url?: string;
  imageUrl?: string;
  tag?: string;
  badge?: number;
}

interface Socket {
  bearer: string;
  isJoined: boolean;
}

interface Frame {
  key: string;
  data: unknown[];
  subscribe?: boolean;
}

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

export class PushServer {
  /** The stored token of each person's device. */
  readonly devices = new Map<string, string>();
  readonly waiting: Sent[] = [];
  readonly confirmed: string[] = [];
  readonly frames: Frame[] = [];
  readonly bearers: string[] = [];
  readonly askedAt: number[] = [];
  readonly sockets = new Set<Bun.ServerWebSocket<Socket>>();
  /** Takes frames and answers none, like a peer that is gone without a word. */
  isSilent = false;
  /** Answers every ask with this instead. */
  refusal: { statusCode: number; data?: object } | null = null;
  port = 0;
  #server: Bun.Server<Socket> | null = null;
  #sent = 0;

  start() {
    this.#server = Bun.serve<Socket>({
      port: this.port,
      fetch: (req, server) => {
        const bearer = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
        this.bearers.push(bearer);
        this.askedAt.push(performance.now());
        return server.upgrade(req, { data: { bearer, isJoined: false } })
          ? undefined
          : new Response(null, { status: 400 });
      },
      websocket: {
        open: (ws) => void this.sockets.add(ws),
        close: (ws) => void this.sockets.delete(ws),
        message: (ws, text) => void this.#answer(ws, JSON.parse(String(text)) as Frame),
      },
    });
    this.port = this.#server.port ?? 0;
    return this;
  }

  async stop() {
    await this.#server?.stop(true);
    this.#server = null;
    this.sockets.clear();
  }

  get joined() {
    return [...this.sockets].filter(({ data }) => data.isJoined);
  }

  asked(key: string) {
    return this.frames.filter((frame) => frame.key === key);
  }

  send(message: Omit<Sent, "messageId"> & { messageId?: string }) {
    const sent = { messageId: `m-${String(++this.#sent).padStart(4, "0")}`, ...message };
    this.waiting.push(sent);
    for (const ws of this.joined) ws.send(JSON.stringify({ type: "pub", roomId: "room", data: sent }));
    return sent;
  }

  /** What the server does as a person signs out: the token goes first, then the socket. */
  signOut(userId: string) {
    this.devices.delete(userId);
    for (const ws of this.sockets) ws.close(4401, "credential revoked");
  }

  #answer(ws: Bun.ServerWebSocket<Socket>, frame: Frame) {
    this.frames.push(frame);
    if (this.isSilent) return;
    const { key, data, subscribe } = frame;
    const reply = (answer: object) => ws.send(JSON.stringify(answer));
    if (key === "__ping") return reply({ type: "pong" });
    if (this.refusal) return reply({ key, error: "refused", ...this.refusal });
    const [userId, token, messageIds] = data as [string, string, string[]?];
    const isLetIn = hashOf(ws.data.bearer) === token && this.devices.get(userId) === token;
    if (!isLetIn) return reply({ key, error: "Forbidden", statusCode: 403 });
    if (key === "desktopMessages" && subscribe) {
      ws.data.isJoined = true;
      return reply({ type: "sub", subscribe: true, roomId: "room" });
    }
    if (key === "waitingDesktopMessages") return reply({ type: "msg", key, data: this.waiting });
    if (key !== "confirmDesktopMessages") return reply({ key, error: "Not Found", statusCode: 404 });
    for (const messageId of messageIds ?? []) {
      this.confirmed.push(messageId);
      const at = this.waiting.findIndex((each) => each.messageId === messageId);
      if (at >= 0) this.waiting.splice(at, 1);
    }
    reply({ type: "msg", key, data: true });
  }
}
