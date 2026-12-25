import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** What `akan build` wrote, started as its image starts it. */
export class BuiltApp {
  static readonly #bootMs = 90_000;
  //? A server gives what it holds 30 s to end once it is told to stop.
  static readonly #stopMs = 40_000;
  readonly origin: string;
  readonly #server: Bun.Subprocess;
  readonly #data: string;

  private constructor(origin: string, server: Bun.Subprocess, data: string) {
    this.origin = origin;
    this.#server = server;
    this.#data = data;
  }

  static async start(distDir: string): Promise<BuiltApp> {
    const cwd = path.resolve(distDir);
    if (!existsSync(path.join(cwd, "main.js"))) throw new Error(`${cwd} holds no main.js: build the app first.`);
    const data = await mkdtemp(path.join(tmpdir(), "akan-built-app-"));
    const port = BuiltApp.#freePort();
    const server = Bun.spawn([process.execPath, "main.js"], {
      cwd,
      //? The build's own env alone, as in the image: this repository's .env is not among what it was built with.
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        PORT: String(port),
        AKAN_SQLITE_DIR: data,
        JWT_SECRET: crypto.randomUUID() + crypto.randomUUID(),
      },
      stdio: ["ignore", "inherit", "inherit"],
    });
    const app = new BuiltApp(`http://127.0.0.1:${port}`, server, data);
    try {
      await BuiltApp.untilReady(app.origin, () => server.exitCode);
    } catch (error) {
      await app.end();
      throw error;
    }
    return app;
  }

  /** The seconds it took. */
  static async untilReady(origin: string, exitCode: () => number | null = () => null): Promise<number> {
    const from = performance.now();
    while (!(await BuiltApp.#isReady(origin))) {
      if (exitCode() !== null) throw new Error(`the server ended with ${exitCode()} before it was ready`);
      if (performance.now() - from > BuiltApp.#bootMs)
        throw new Error(`the server was not ready within ${BuiltApp.#bootMs / 1000} s`);
      await Bun.sleep(200);
    }
    return (performance.now() - from) / 1000;
  }

  static #freePort() {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = probe;
    probe.stop(true);
    return port;
  }

  static async #isReady(origin: string) {
    return await fetch(new URL("/_akan/app/ready", origin)).then(
      ({ ok }) => ok,
      () => false,
    );
  }

  /** Told to stop, it has to end by itself with exit code 0. */
  async stop() {
    this.#server.kill("SIGTERM");
    const code = await Promise.race([this.#server.exited, Bun.sleep(BuiltApp.#stopMs).then(() => null)]);
    if (code !== 0) throw new Error(code === null ? "the server did not stop when told to" : `it stopped with ${code}`);
  }

  async end() {
    this.#server.kill("SIGKILL");
    await this.#server.exited;
    await rm(this.#data, { recursive: true, force: true });
  }
}
