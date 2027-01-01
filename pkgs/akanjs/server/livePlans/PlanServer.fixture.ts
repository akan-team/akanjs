import path from "node:path";
import { ConformanceEnv } from "../../test/conformance";
import { TestFolders } from "../../test/testFolders";
import { TestPort } from "../../test/testPort";
import { until } from "../../test/until";

/** A server in a process of its own, which can be stopped or killed and started again over the same database. */
export class PlanServer {
  readonly port = TestPort.next();
  readonly #dir: string;
  readonly #env: Record<string, string>;
  #child: Bun.Subprocess | null = null;
  #boots = 0;

  private constructor(dir: string, env: Record<string, string>) {
    this.#dir = dir;
    this.#env = env;
  }

  /** One, or two over one database that tell each other of its writes. */
  static async open({ redis }: { redis?: string } = {}) {
    const { dir } = TestFolders.make("akan-live-plans");
    const env: Record<string, string> = redis
      ? {
          AKAN_DATABASE_MODE: "multiple",
          AKAN_PUBLIC_REPO_NAME: ConformanceEnv.uniqueName("plans").toLowerCase(),
          REDIS_URI: redis,
        }
      : {};
    const servers = Array.from({ length: redis ? 2 : 1 }, () => new PlanServer(dir, env));
    //? One after the other: the second finds the schema the first created, as a scaled-out deployment does.
    for (const server of servers) await server.start();
    return servers;
  }

  get origin() {
    return `http://127.0.0.1:${this.port}`;
  }

  async start() {
    const file = (name: string) => path.join(this.#dir, name);
    const log = Bun.file(file(`server${this.port}-${this.#boots++}.log`));
    this.#child = Bun.spawn(["bun", path.join(import.meta.dir, "planServer.instance.ts")], {
      cwd: path.join(import.meta.dir, "../.."),
      env: {
        ...ConformanceEnv.isolatedProcessEnv(),
        ...this.#env,
        PORT: String(this.port),
        AKAN_TEST_INSTANCE_ENV: JSON.stringify({
          workspaceRoot: this.#dir,
          solid: { filePath: file("solid.db") },
          database: { sqlite: { filePath: file("data.db"), journalMode: "WAL", busyTimeoutMs: 5_000 } },
        }),
      },
      stdout: log,
      stderr: log,
    });
    const child = this.#child;
    const said = async () => await log.text().catch(() => "");
    await until(
      async () => {
        if (child.exitCode !== null) throw new Error(`the server ended:\n${(await said()).slice(-2_000)}`);
        return (await said()).includes("ready\n");
      },
      45_000,
      10,
    );
  }

  async stop(signal: "SIGTERM" | "SIGKILL" = "SIGTERM") {
    const child = this.#child;
    if (!child) return;
    child.kill(signal);
    await until(() => child.exitCode !== null || child.signalCode !== null, 20_000, 5).catch(async () => {
      child.kill("SIGKILL");
      await child.exited;
      throw new Error(`the server did not end by ${signal}`);
    });
  }
}
