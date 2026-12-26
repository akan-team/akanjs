import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type CpuReading, ProcessCpu } from "./ProcessCpu";

/** `direct` is a server on the port itself; a number is the gateway with that many replicas behind it. */
export type SpeedMode = "direct" | number;

/** A copy of a build, started as its image starts it. */
export class SpeedServer {
  static readonly filePath = "/speed-1mb.bin";
  static readonly #fileBytes = 1024 * 1024;
  static readonly #bootMs = 90_000;
  static readonly #stopMs = 40_000;
  static readonly #memos = 100;

  //? It is told how many replicas are ready, where anybody else is told only that one is.
  static readonly #statusToken = crypto.randomUUID();

  readonly origin: string;
  readonly #proc: Bun.Subprocess;
  readonly #folder: string;

  private constructor(origin: string, proc: Bun.Subprocess, folder: string) {
    this.origin = origin;
    this.#proc = proc;
    this.#folder = folder;
  }

  static async start(build: string, mode: SpeedMode, cpus: string | null): Promise<SpeedServer> {
    //? Beside the build, so that all of it finds the one React of its own `node_modules`: elsewhere Bun takes the
    //? packages from its cache, and a build of 4.0.0, which loads its pages by their first path, then has two.
    const folder = await mkdtemp(path.join(path.dirname(path.resolve(build)), "speed-"));
    const app = path.join(folder, "app");
    await cp(build, app, { recursive: true });
    const file = new Uint8Array(SpeedServer.#fileBytes);
    for (let at = 0; at < file.length; at += 65_536) crypto.getRandomValues(file.subarray(at, at + 65_536));
    await writeFile(path.join(app, "public", SpeedServer.filePath), file);
    const port = SpeedServer.#freePort();
    const proc = Bun.spawn([...(cpus ? ["taskset", "--cpu-list", cpus] : []), process.execPath, "main.js"], {
      cwd: app,
      //? The build's own env alone, as in the image: this repository's .env is not among what it was built with.
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        PORT: String(port),
        AKAN_WS_BASE_PORT: String(SpeedServer.#freePort()),
        AKAN_SQLITE_DIR: path.join(folder, "data"),
        AKAN_PUBLIC_LOG_LEVEL: "warn",
        AKAN_STATUS_TOKEN: SpeedServer.#statusToken,
        JWT_SECRET: crypto.randomUUID() + crypto.randomUUID(),
        //? A build names "cloud", where minimal stores no memo for anybody, and its server lets the environment win.
        AKAN_PUBLIC_OPERATION_MODE: "local",
        AKAN_REPLICA: `0,0,${mode === "direct" ? 1 : mode}`,
        AKAN_SOLO: String(mode === "direct"),
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    const server = new SpeedServer(`http://127.0.0.1:${port}`, proc, folder);
    try {
      await server.#untilReady(mode === "direct" ? 0 : mode);
      return server;
    } catch (error) {
      await server.stop();
      throw error;
    }
  }

  /** Stores more memos than a list shows, and answers the id of one. */
  async fill(): Promise<string> {
    let id = "";
    for (let stored = 0; stored < SpeedServer.#memos; stored += 1) {
      const answer = await fetch(`${this.origin}/api/memo/createMemo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { name: `Memo ${stored}` } }),
      });
      if (!answer.ok) throw new Error(`a memo was answered with ${answer.status}: ${await answer.text()}`);
      ({ id } = (await answer.json()) as { id: string });
    }
    return id;
  }

  async cpu(): Promise<CpuReading> {
    return await ProcessCpu.of(this.#proc.pid);
  }

  async stop() {
    this.#proc.kill("SIGTERM");
    const ended = await Promise.race([this.#proc.exited, Bun.sleep(SpeedServer.#stopMs).then(() => null)]);
    if (ended === null) this.#proc.kill("SIGKILL");
    await this.#proc.exited;
    await rm(this.#folder, { recursive: true, force: true });
  }

  async #untilReady(replicas: number) {
    const from = performance.now();
    while (!(await this.#isReady(replicas))) {
      if (this.#proc.exitCode !== null) throw new Error(`the server ended with ${this.#proc.exitCode} at its start`);
      if (performance.now() - from > SpeedServer.#bootMs)
        throw new Error(`the server was not ready within ${SpeedServer.#bootMs / 1000} s`);
      await Bun.sleep(200);
    }
  }

  async #isReady(replicas: number) {
    const headers = { authorization: `Bearer ${SpeedServer.#statusToken}` };
    const answer = await fetch(`${this.origin}/_akan/app/ready`, { headers }).catch(() => null);
    if (!answer?.ok) return false;
    const { children = [] } = (await answer.json()) as { children?: { ready: boolean }[] };
    return children.filter(({ ready }) => ready).length >= replicas;
  }

  static #freePort() {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = probe;
    void probe.stop(true);
    return port;
  }
}
