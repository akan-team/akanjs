import { chmod, rm } from "node:fs/promises";
import { Logger } from "../../common/Logger";
import { keepsModeBits } from "../lifecycle/hostPlatform";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { LogControlError } from "./logControlError";
import type { LogHub, LogHubCoverage, LogHubEntry } from "./logHub";
import { type LogQuery, LogQueryMatcher } from "./logQuery";

export type LogControlRequest =
  | { cmd: "subscribe"; query?: Record<string, unknown>; replay?: number }
  | { cmd: "unsubscribe"; id: string }
  | { cmd: "history"; query?: Record<string, unknown> }
  | { cmd: "coverage" };

export type LogControlResponse =
  | { type: "subscribed"; id: string; query: LogQuery; coverage: LogHubCoverage }
  | { type: "unsubscribed"; id: string }
  | { type: "record"; id?: string; seq: number; record: LogHubEntry["record"] }
  | { type: "history"; entries: LogHubEntry[]; coverage: LogHubCoverage }
  | { type: "coverage"; coverage: LogHubCoverage }
  | { type: "dropped"; count: number }
  | { type: "error"; message: string };

interface ClientState {
  inbox: string;
  decoder: TextDecoder;
  pending: Buffer[];
  pendingBytes: number;
  droppedWhilePending: number;
  subscriptions: Map<string, () => void>;
}

// Security: the socket's 0600 file mode is the whole authentication — no TCP port is ever opened. Windows ignores the
// mode and checks the socket file's ACL, inherited from its folder: the runtime folder, a carried server's under
// %LOCALAPPDATA%, or the user's temp folder when that path is too long to bind.
// Never log per delivered record here: a subscriber to everything would receive its own delivery line, forever.
export class LogControlSocket {
  static readonly fileName = "akan-control.sock";
  static readonly maxPendingBytes = 1024 * 1024;
  static readonly maxInboxBytes = 64 * 1024;
  //? Starts and stops on one path take turns, across instances: a restart would otherwise find an abandoned start's
  //? socket still bound, and give up.
  static readonly #turns = new Map<string, Promise<void>>();

  static pathIn(runtimeDir: string) {
    return UnixSocketPath.pathFor(runtimeDir, LogControlSocket.fileName);
  }

  readonly path: string;
  readonly #runtimeDir: string;
  readonly #hub: LogHub;
  readonly #logger = new Logger("LogControlSocket");
  #server: ReturnType<typeof Bun.listen<ClientState>> | null = null;
  #generation = 0;

  constructor(hub: LogHub, runtimeDir: string) {
    this.#hub = hub;
    this.#runtimeDir = runtimeDir;
    this.path = LogControlSocket.pathIn(runtimeDir);
  }

  static async open(hub: LogHub, runtimeDir: string, logger: Logger): Promise<LogControlSocket | null> {
    const control = new LogControlSocket(hub, runtimeDir);
    try {
      await control.start();
      return control;
    } catch (error) {
      logger.warn(
        `Log control socket unavailable at ${control.path}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  async start() {
    const generation = ++this.#generation;
    await this.#takeTurn(() => this.#listen(generation));
  }

  async stop() {
    this.#generation += 1;
    await this.#takeTurn(() => this.#close());
  }

  async #takeTurn(task: () => Promise<void>) {
    const turns = LogControlSocket.#turns;
    const turn = (turns.get(this.path) ?? Promise.resolve()).then(task);
    const settled = turn.catch(() => undefined);
    turns.set(this.path, settled);
    try {
      await turn;
    } finally {
      if (turns.get(this.path) === settled) turns.delete(this.path);
    }
  }

  //? An owner stopped before `open` hands it this instance can't stop() it, but it closes the hub.
  #abandoned(generation: number) {
    return generation !== this.#generation || this.#hub.closed;
  }

  async #listen(generation: number) {
    await UnixSocketPath.prepare(this.#runtimeDir, LogControlSocket.fileName);
    //? A test or script run from inside an app shares `akan start`'s runtime dir; unlinking a live socket would leave
    //? that dev server unreachable by `akan logs` until it restarts.
    if (await UnixSocketPath.answers(this.path))
      throw new LogControlError("socketInUse", "another server is listening on it");
    if (this.#abandoned(generation)) return;
    await rm(this.path, { force: true });
    if (this.#abandoned(generation)) return;
    //* Under a 0177 umask, since the chmod below lands only after listen and a looser umask leaves it open till then.
    const umask = keepsModeBits() ? process.umask(0o177) : null;
    try {
      this.#server = Bun.listen<ClientState>({
        unix: this.path,
        socket: {
          open: (socket) => {
            socket.data = {
              inbox: "",
              decoder: new TextDecoder(),
              pending: [],
              pendingBytes: 0,
              droppedWhilePending: 0,
              subscriptions: new Map(),
            };
          },
          data: (socket, chunk) => this.#onData(socket, chunk),
          drain: (socket) => this.#drain(socket),
          close: (socket) => this.#release(socket),
          error: (socket, error) => {
            this.#logger.debug(`control socket client error: ${error.message}`);
            this.#release(socket);
          },
        },
      });
    } finally {
      if (umask !== null) process.umask(umask);
    }
    try {
      await chmod(this.path, 0o600);
    } catch (error) {
      await this.#close();
      throw error;
    }
    if (this.#abandoned(generation)) await this.#close();
  }

  //? Only the socket this instance bound is unlinked: one that never listened would remove another server's.
  async #close() {
    const server = this.#server;
    this.#server = null;
    if (!server) return;
    server.stop(true);
    await rm(this.path, { force: true });
  }

  #onData(socket: Bun.Socket<ClientState>, chunk: Buffer) {
    const state = socket.data;
    state.inbox += state.decoder.decode(chunk, { stream: true });
    if (state.inbox.length > LogControlSocket.maxInboxBytes) {
      this.#write(socket, { type: "error", message: "request line too long" });
      socket.end();
      return;
    }
    let newline = state.inbox.indexOf("\n");
    while (newline >= 0) {
      const line = state.inbox.slice(0, newline).trim();
      state.inbox = state.inbox.slice(newline + 1);
      if (line) this.#dispatch(socket, line);
      newline = state.inbox.indexOf("\n");
    }
  }

  #dispatch(socket: Bun.Socket<ClientState>, line: string) {
    let request: LogControlRequest;
    try {
      request = JSON.parse(line) as LogControlRequest;
    } catch {
      this.#write(socket, { type: "error", message: "request is not JSON" });
      return;
    }
    switch (request.cmd) {
      case "subscribe": {
        const query = LogQueryMatcher.parse(request.query ?? {});
        const { id, unsubscribe } = this.#hub.subscribe(query, (entry) =>
          this.#write(socket, { type: "record", id, seq: entry.seq, record: entry.record }),
        );
        socket.data.subscriptions.set(id, unsubscribe);
        this.#write(socket, { type: "subscribed", id, query, coverage: this.#hub.coverage() });
        if (request.replay) {
          const { entries } = this.#hub.history({ ...query, limit: request.replay });
          for (const entry of entries)
            this.#write(socket, { type: "record", id, seq: entry.seq, record: entry.record });
        }
        return;
      }
      case "unsubscribe": {
        socket.data.subscriptions.get(request.id)?.();
        socket.data.subscriptions.delete(request.id);
        this.#write(socket, { type: "unsubscribed", id: request.id });
        return;
      }
      case "history": {
        const { entries, coverage } = this.#hub.history(LogQueryMatcher.parse(request.query ?? {}));
        this.#write(socket, { type: "history", entries, coverage });
        return;
      }
      case "coverage":
        this.#write(socket, { type: "coverage", coverage: this.#hub.coverage() });
        return;
      default:
        this.#write(socket, { type: "error", message: `unknown cmd ${String((request as { cmd?: unknown }).cmd)}` });
    }
  }

  //? Only a record may be left out: the client matches every other line to its requests in order, and waits for each.
  #write(socket: Bun.Socket<ClientState>, response: LogControlResponse) {
    const state = socket.data;
    const line = Buffer.from(`${JSON.stringify(response)}\n`);
    const full = state.pendingBytes > 0 && state.pendingBytes + line.byteLength > LogControlSocket.maxPendingBytes;
    if (full && response.type === "record") {
      state.droppedWhilePending += 1;
      return;
    }
    state.pending.push(line);
    state.pendingBytes += line.byteLength;
    if (state.pending.length === 1) this.#send(socket);
  }

  #drain(socket: Bun.Socket<ClientState>) {
    const state = socket.data;
    this.#send(socket);
    if (state.pending.length || !state.droppedWhilePending) return;
    const count = state.droppedWhilePending;
    state.droppedWhilePending = 0;
    this.#write(socket, { type: "dropped", count });
  }

  #send(socket: Bun.Socket<ClientState>) {
    const state = socket.data;
    for (let line = state.pending[0]; line; line = state.pending[0]) {
      const written = Math.max(0, socket.write(line));
      state.pendingBytes -= written;
      if (written < line.byteLength) {
        state.pending[0] = line.subarray(written);
        return;
      }
      state.pending.shift();
    }
  }

  #release(socket: Bun.Socket<ClientState>) {
    const state = socket.data as ClientState | undefined;
    if (!state) return;
    for (const unsubscribe of state.subscriptions.values()) unsubscribe();
    state.subscriptions.clear();
  }
}
