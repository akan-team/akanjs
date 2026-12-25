import type { Logger } from "akanjs/common";

/** Another server that answers `localhost` on a port this process holds on 127.0.0.1 alone. */
export class LocalhostHolder {
  static readonly #waitMs = 1_000;

  //? A browser asks ::1 before 127.0.0.1, and a server on ::1, or on every address, may share the port with ours.
  static async on(port: number): Promise<string | null> {
    if (!(await LocalhostHolder.#answers(port))) return null;
    return await LocalhostHolder.#nameOf(port);
  }

  static async tell(port: number, logger: Logger) {
    const holder = await LocalhostHolder.on(port);
    if (!holder) return;
    logger.error(
      `http://localhost:${port} reaches ${holder}, not this app: it holds the port on ::1, which a browser asks first, ` +
        `and the app's own requests go there too. Stop it, or give this app another port with AKAN_DEV_PORT. ` +
        `This app answers at http://127.0.0.1:${port}.`,
    );
  }

  static async #answers(port: number) {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => resolve(false), LocalhostHolder.#waitMs);
    Bun.connect({ hostname: "::1", port, socket: { data: () => undefined, open: () => resolve(true) } }).then(
      async (socket) => {
        await promise;
        socket.end();
      },
      () => resolve(false),
    );
    return await promise.finally(() => clearTimeout(timer));
  }

  //? Windows and a slim Linux image carry no `lsof`: there the holder goes unnamed.
  static async #nameOf(port: number) {
    try {
      const lsof = Bun.spawn(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], { stderr: "ignore" });
      const listing = await new Response(lsof.stdout).text();
      for (const [, pid, command] of listing.matchAll(/^p(\d+)\n(?:.*\n)*?c(.+)$/gm))
        if (Number(pid) !== process.pid) return `pid ${pid} (${command})`;
    } catch {
      return "another program";
    }
    return "another program";
  }
}
