import path from "node:path";
import { TestTempDir } from "@akanjs/cli/application/testTempDir";

/**
 * Starts an app, takes away what it stands on for a while, and looks at what its callers meet meanwhile and whether
 * all goes on by itself afterwards: Postgres, Redis, the disk under SQLite, and the app's own processes.
 *
 *   bun infra/test/runOutages.ts                 every case, two files at once
 *   bun infra/test/runOutages.ts redis disk      only the files of these names
 *
 * It needs Docker, and removes the containers it started also when a case failed.
 */
class Outages {
  static readonly #folder = path.join(import.meta.dir, "outage");
  static readonly #atOnce = 2;
  static readonly #prefix = `${process.env.OUTAGE_PREFIX ?? "akan-outage"}-${process.pid}`;

  static async run(names: string[]) {
    const all = [...new Bun.Glob("*Outage.test.ts").scanSync(Outages.#folder), "replicaLoss.test.ts"].sort();
    const files = names.length ? all.filter((file) => names.some((name) => file.startsWith(name))) : all;
    if (!files.length) throw new Error(`No file is named ${names.join(" or ")}. The files: ${all.join(", ")}`);
    const waiting = files.values();
    const failed: string[] = [];
    await TestTempDir.use(async (temp) => {
      const runs = Array.from({ length: Outages.#atOnce }, async () => {
        for (const file of waiting) if (!(await Outages.#passes(file, temp))) failed.push(file);
      });
      try {
        await Promise.all(runs);
      } finally {
        await Outages.#removeContainers();
      }
    });
    for (const file of files) console.info(`${failed.includes(file) ? "FAIL" : "pass"}  ${file}`);
    return failed.length ? 1 : 0;
  }

  static async #passes(file: string, temp: NodeJS.ProcessEnv) {
    const proc = Bun.spawn(["bun", "test", "--isolate", `./${file}`], {
      cwd: Outages.#folder,
      env: { ...process.env, ...temp, AKAN_TRY_OUTAGES: "1", OUTAGE_PREFIX: Outages.#prefix },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    await Bun.write(Bun.stdout, `\n== ${file}\n${out}${err}`);
    return (await proc.exited) === 0;
  }

  static async #removeContainers() {
    const left = await Bun.$`docker ps --all --quiet --filter name=^${Outages.#prefix}`.quiet().nothrow().text();
    const ids = left.split("\n").filter(Boolean);
    if (ids.length) await Bun.$`docker rm --force --volumes ${ids}`.quiet().nothrow();
  }
}

process.exit(await Outages.run(process.argv.slice(2)));
