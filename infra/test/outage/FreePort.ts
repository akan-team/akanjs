/** A port nothing listens on, for a server or a container that is to keep it. */
export class FreePort {
  //? Below what macOS and Linux give outgoing calls: one of those would take the port of a neighbour that is away.
  static readonly #range = { from: 20_000, size: 12_000 };

  static next(): number {
    const port = FreePort.#range.from + Math.floor(Math.random() * FreePort.#range.size);
    try {
      const probe = Bun.serve({ port, fetch: () => new Response() });
      void probe.stop(true);
      return port;
    } catch {
      return FreePort.next();
    }
  }
}
