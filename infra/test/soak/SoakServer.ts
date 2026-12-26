import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BuiltApp } from "../builtApp/BuiltApp";
import type { SoakReading } from "./probe";
import { SoakProcesses } from "./SoakProcesses";

export interface SoakServerOption {
  holders?: boolean;
  /** On top of what every soak server is started with. */
  env?: Record<string, string>;
}

/** A server the soak visits, with its probe in every process. */
export class SoakServer {
  //? Longer than the rate limits, the rooms a socket may come back to and the changes a live list replays are kept.
  static readonly #aheadMs = 12 * 60_000;
  static readonly #env = {
    AKAN_PUBLIC_LOG_LEVEL: "error",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    //? The log ring holds 2000 lines, and a visit's lines are longer or shorter than those they replace.
    AKAN_LOG_BUFFER: "20",
    //? Both would take the clock that runs ahead for a process that hangs.
    AKAN_EVENT_LOOP_LAG_WARN_MS: "3600000",
    AKAN_HEALTH_TIMEOUT_MS: "3600000",
  };
  static readonly emailCode = "135790";
  readonly origin: string;
  readonly #data: string;
  readonly #processes: SoakProcesses;
  readonly #end: () => Promise<unknown>;

  private constructor(origin: string, data: string, processes: SoakProcesses, end: () => Promise<unknown>) {
    this.origin = origin;
    this.#data = data;
    this.#processes = processes;
    this.#end = end;
  }

  /** A built app behind its gateway: that, one replica and the worker that renders its pages. */
  static async ofBuild(folder: string, { holders, env }: SoakServerOption = {}): Promise<SoakServer> {
    const processes = await SoakProcesses.open();
    const app = await BuiltApp.start(folder, {
      ...SoakServer.#env,
      ...processes.env({ holders, aheadMs: SoakServer.#aheadMs }),
      AKAN_SOLO: "false",
      AKAN_WS_BASE_PORT: String(BuiltApp.freePort()),
      ...env,
    });
    return new SoakServer(app.origin, "", processes, async () => await app.end());
  }

  /** The signals of `libs/shared` and of `apiServer.ts`, in one process. */
  static async ofApi({ holders, env }: SoakServerOption = {}): Promise<SoakServer> {
    const processes = await SoakProcesses.open();
    const data = await mkdtemp(path.join(tmpdir(), "akan-soak-data-"));
    const said = path.join(data, "said.log");
    const port = BuiltApp.freePort();
    const server = Bun.spawn([process.execPath, path.join(import.meta.dir, "apiServer.ts")], {
      cwd: data,
      //? It tells of every call that is meant to fail.
      stdio: ["ignore", Bun.file(said), Bun.file(said)],
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        ...SoakServer.#env,
        ...processes.env({ holders, aheadMs: SoakServer.#aheadMs }),
        //? Both together have `libs/util` keep every mail to itself.
        NODE_ENV: "test",
        AKAN_PUBLIC_ENV: "testing",
        AKAN_PUBLIC_APP_NAME: "soak",
        AKAN_PUBLIC_REPO_NAME: "akansoak",
        AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
        AKAN_DATABASE_MODE: "single",
        MASTER_EMAILCODE: SoakServer.emailCode,
        PORT: String(port),
        AKAN_PUBLIC_SERVER_PORT: String(port),
        AKAN_SOAK_DATA: data,
        //? Uploads of a server under test go there.
        TMPDIR: data,
        ...env,
      },
    });
    const origin = `http://127.0.0.1:${port}`;
    const end = async () => {
      server.kill("SIGKILL");
      await server.exited;
      await rm(data, { recursive: true, force: true });
    };
    try {
      await BuiltApp.untilReady(origin, () => server.exitCode);
    } catch (error) {
      console.error(await Bun.file(said).text());
      await end();
      throw error;
    }
    return new SoakServer(origin, data, processes, end);
  }

  /**
   * What `ofApi` holds on disk besides its models once `ms` have gone by: the rows of its store, such as sessions and
   * jobs, and the parts of uploads.
   */
  async keptAfter(ms: number): Promise<Record<string, number>> {
    await this.#processes.setAhead(ms);
    await this.read();
    const db = new Database(path.join(this.#data, "solid.db"), { readonly: true });
    try {
      const tables = db.query<{ name: string }, []>("select name from sqlite_master where type = 'table'").all();
      const rows = tables.map(({ name }) => [
        name,
        db.query<{ rows: number }, []>(`select count(*) as rows from "${name}"`).get()?.rows ?? 0,
      ]);
      const parts = await Array.fromAsync(new Bun.Glob("akan-signal-test/**/fileParts/*").scan(this.#data));
      return Object.fromEntries([...rows, ["fileParts", parts.length]]);
    } finally {
      db.close();
    }
  }

  async read(): Promise<Map<number, SoakReading>> {
    return await this.#processes.read();
  }

  async end() {
    await this.#end();
    await this.#processes.close();
  }
}
