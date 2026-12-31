import { connect, createServer, type Server, type Socket } from "node:net";

/** A port in front of a backend that a test can close, freeze and open again, as an outage does. */
export class TcpProxy {
  readonly #links = new Set<{ client: Socket; upstream: Socket }>();
  readonly #stranded = new Set<{ client: Socket; upstream: Socket }>();
  readonly #target: { host: string; port: number };
  #server: Server | null = null;
  #frozen = false;
  #turningAway = false;
  port = 0;
  /** How often a connection was asked anew after it had answered. */
  turns = 0;

  private constructor(target: { host: string; port: number }) {
    this.#target = target;
  }

  static async open(target: { host: string; port: number }) {
    const proxy = new TcpProxy(target);
    await proxy.accept();
    return proxy;
  }

  /** `url` with this proxy in the place of its host. */
  urlOf(url: string) {
    const through = new URL(url);
    through.hostname = "127.0.0.1";
    through.port = String(this.port);
    return through.toString();
  }

  async accept() {
    const server = createServer((client) => {
      if (this.#turningAway) return void client.destroy();
      const upstream = connect(this.#target);
      const link = { client, upstream };
      this.#links.add(link);
      for (const [from, to] of [
        [client, upstream],
        [upstream, client],
      ] as const) {
        from.on("data", (data) => void to.write(data));
        from.on("error", () => undefined);
        from.on("close", () => {
          this.#links.delete(link);
          to.destroy();
        });
      }
      let isAnswered = false;
      upstream.on("data", () => {
        isAnswered = true;
      });
      client.on("data", () => {
        if (isAnswered) this.turns++;
        isAnswered = false;
      });
      if (this.#frozen) this.#hold(link);
    });
    await new Promise<void>((resolve) => server.listen(this.port, "127.0.0.1", resolve));
    this.port = (server.address() as { port: number }).port;
    this.#server = server;
  }

  /** Ends every connection; new ones are still accepted. */
  cut() {
    for (const { client, upstream } of this.#links) {
      client.destroy();
      upstream.destroy();
    }
  }

  /** Ends every connection and refuses new ones until `accept`. */
  async refuse() {
    const server = this.#server;
    this.#server = null;
    const closed = new Promise((resolve) => server?.close(resolve));
    this.cut();
    await closed;
  }

  /** Ends every connection, and each new one as soon as it is accepted, as a balancer with no backend does. */
  turnAway(on = true) {
    this.#turningAway = on;
    if (on) this.cut();
  }

  /** Accepts, and carries nothing either way until `thaw`. */
  freeze() {
    this.#frozen = true;
    for (const link of this.#links) this.#hold(link);
  }

  /** What is open now carries nothing any more and never ends, as when the other machine is gone; new ones work. */
  strand() {
    this.#frozen = false;
    for (const link of this.#links) {
      this.#hold(link);
      this.#stranded.add(link);
      this.#links.delete(link);
    }
  }

  /** The backend goes on doing what it is asked, and nobody hears of it. */
  loseAnswers() {
    for (const { upstream } of this.#links) upstream.pause();
  }

  thaw() {
    this.#frozen = false;
    for (const { client, upstream } of this.#links) {
      client.resume();
      upstream.resume();
    }
  }

  async close() {
    for (const { client, upstream } of this.#stranded) {
      client.destroy();
      upstream.destroy();
    }
    if (this.#server) await this.refuse();
  }

  #hold({ client, upstream }: { client: Socket; upstream: Socket }) {
    client.pause();
    upstream.pause();
  }
}
