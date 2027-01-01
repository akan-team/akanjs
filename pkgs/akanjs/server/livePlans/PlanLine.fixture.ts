import { connect, createServer, type Server, type Socket } from "node:net";

/** One direction of a line, on which nothing overtakes what was sent before it. */
class Way {
  readonly #due: { at: number; run: () => void }[] = [];

  pass(waitMs: number, run: () => void) {
    if (!waitMs && !this.#due.length) return run();
    const at = Math.max(this.#due.at(-1)?.at ?? 0, performance.now() + waitMs);
    this.#due.push({ at, run });
    if (this.#due.length === 1) this.#wait();
  }

  #wait() {
    const [next] = this.#due;
    if (next) setTimeout(() => this.#release(), Math.max(next.at - performance.now(), 0));
  }

  #release() {
    while (this.#due[0] && this.#due[0].at <= performance.now()) this.#due.shift()?.run();
    this.#wait();
  }
}

interface Link {
  ends: [Socket, Socket];
  asksSocket: boolean;
  /** Whether the page has the server's answer to its handshake, for which a browser has a time limit of its own. */
  isSocket: boolean;
  isDead: boolean;
}

export interface PlanRead {
  path: string;
  isCount: boolean;
  at: number;
}

/** The way from one page to the server: slow, cut, refusing, or open and carrying nothing. */
export class PlanLine {
  static readonly #reads = /GET (\/api\/\w+\/\w+(List|Insight)\S*) HTTP/g;
  /** The lists and counts the page asked for. */
  readonly reads: PlanRead[] = [];
  /** How often the page opened its websocket. */
  sockets = 0;
  readonly #to: number;
  readonly #links = new Set<Link>();
  readonly #dead = new Set<Socket>();
  //? An event that an answer overtakes may count a row of another page twice, until the list is read again.
  readonly #ways = [new Way(), new Way()];
  #server: Server | null = null;
  #isRefusing = false;
  /** How long each piece takes at most, drawn anew for every piece. */
  lagMs = 0;
  /** How much longer an answer takes than an event that came with it. */
  tardyMs = 0;
  port = 0;

  private constructor(to: number) {
    this.#to = to;
  }

  static async open(to: number) {
    const line = new PlanLine(to);
    const server = createServer((client) => line.#carry(client));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    line.port = (server.address() as { port: number }).port;
    line.#server = server;
    return line;
  }

  get origin() {
    return `http://127.0.0.1:${this.port}`;
  }

  get isRefusing() {
    return this.#isRefusing;
  }

  #carry(client: Socket) {
    if (this.#isRefusing) return void client.destroy();
    const upstream = connect({ host: "127.0.0.1", port: this.#to });
    const link: Link = { ends: [client, upstream], asksSocket: false, isSocket: false, isDead: false };
    client.once("data", (data) => {
      link.asksSocket = data.includes("/api/ws");
      if (link.asksSocket) this.sockets += 1;
    });
    this.#links.add(link);
    client.on("data", (data) => this.#note(data));
    for (const [idx, [from, to]] of [link.ends, link.ends.toReversed()].entries()) {
      const way = this.#ways[idx];
      const own = new Way();
      const pass = (run: () => void) =>
        way.pass(Math.random() * this.lagMs, () =>
          own.pass(from === upstream && !link.asksSocket ? this.tardyMs : 0, run),
        );
      from.on("data", (data) => {
        if (link.isDead) return;
        pass(() => {
          if (link.isDead || to.destroyed) return;
          to.write(data);
          if (to === client) link.isSocket = link.asksSocket;
        });
      });
      from.on("error", () => undefined);
      from.on("close", () => {
        if (!link.isDead) pass(() => to.destroy());
        this.#links.delete(link);
      });
    }
  }

  #note(data: Buffer | string) {
    for (const [, path, kind] of data.toString().matchAll(PlanLine.#reads))
      this.reads.push({ path, isCount: kind === "Insight", at: performance.now() });
  }

  /** Counts from here on. */
  forget() {
    this.reads.length = 0;
    this.sockets = 0;
  }

  /** Ends every connection; new ones are taken. */
  cut() {
    for (const { ends } of this.#links) for (const end of ends) end.destroy();
  }

  refuse() {
    this.#isRefusing = true;
    this.cut();
  }

  accept() {
    this.#isRefusing = false;
  }

  /** The page's websocket stays open and carries nothing any more; the server hears of it as of a machine that is gone. */
  strand() {
    for (const link of this.#links) {
      const [client, upstream] = link.ends;
      link.isDead = link.isSocket;
      if (link.isSocket) this.#dead.add(client);
      else client.destroy();
      upstream.destroy();
    }
  }

  async close() {
    this.refuse();
    for (const client of this.#dead) client.destroy();
    await new Promise((resolve) => this.#server?.close(resolve));
  }
}
