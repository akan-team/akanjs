import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import type { PostgresDatabase } from "../database.adaptor";

for (const way of ["postgres", "pooler"] as const)
  describe.if(ConformanceEnv.has("index build", "postgres") && ConformanceEnv.has("index build", way))(
    `an index two processes build (${way})`,
    () => {
      const table = ConformanceEnv.uniqueName("built");
      let direct: SqlDriver;
      let processes: SqlDriver[] = [];

      beforeAll(async () => {
        direct = await ConformanceEnv.openSqlDriver("postgres");
        const { url } = direct.database.config as { url: string };
        const at = way === "pooler" ? (ConformanceEnv.url("pooler") as string) : url;
        processes = [await direct.through(at), await direct.through(at)];
        await processes[0]?.database
          .getConnection()
          .execute(`CREATE TABLE "${table}" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
      });

      afterAll(async () => {
        for (const { database } of processes.slice(0, 1))
          await database.getConnection().execute(`DROP TABLE IF EXISTS "${table}"`);
        for (const { close } of processes) await close();
        await direct.close();
      });

      test("is built by one of them, and the other finds it, though a build waits for every statement begun before", async () => {
        const [first, second] = processes.map(({ database }) => database as PostgresDatabase);
        if (!first || !second) throw new Error("no two processes");
        const name = `${table}_idx`;
        let built = 0;
        const build = async (database: PostgresDatabase) =>
          await database.buildIndexConcurrently({
            name,
            next: `${name}_next`,
            create: (index) => {
              built++;
              return `CREATE INDEX CONCURRENTLY "${index}" ON "${table}" ("title")`;
            },
            replace: false,
          });
        let builds: Promise<void>[] = [];
        await first.transaction(async () => {
          await first.getConnection().prepare(`INSERT INTO "${table}" ("title") VALUES (?)`).run("holds the build");
          builds = [first, second].map(async (database) => await Bun.sleep(0).then(async () => await build(database)));
          await Bun.sleep(300);
        });
        await Promise.all(builds);
        expect(built).toBe(1);
        expect(await second.hasValidIndex(name)).toBe(true);
      });
    },
  );
