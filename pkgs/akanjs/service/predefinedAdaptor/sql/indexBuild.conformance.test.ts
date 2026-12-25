import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";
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

      const replacing = () => {
        const declared = [`${table}_by_id`, `${table}_by_title`];
        const built: string[] = [];
        const replaceAll = async (database: PostgresDatabase, hash: string) => {
          for (const name of declared)
            await database.buildIndexConcurrently({
              name,
              next: `${name}_next`,
              create: (index) => {
                built.push(name);
                return `CREATE INDEX CONCURRENTLY "${index}" ON "${table}" ("title", "id")`;
              },
              replace: true,
              table,
              declared,
              record: { key: `index:${table}:${name}`, hash },
            });
        };
        return { declared, built, replaceAll };
      };

      test("is replaced by one of them, though the table has another to replace", async () => {
        const databases = processes.map(({ database }) => database as PostgresDatabase);
        const [first] = databases;
        if (!first) throw new Error("no process");
        const { declared, built, replaceAll } = replacing();
        let isBuilding = true;
        const writers = [0, 100].map(async (ms) => {
          await Bun.sleep(ms);
          while (isBuilding)
            await first.transaction(async () => {
              await first.getConnection().execute(`UPDATE "${table}" SET "title" = "title" WHERE false`);
              await Bun.sleep(200);
            });
        });
        const ended = await Promise.allSettled(databases.map(async (database) => await replaceAll(database, "new")));
        isBuilding = false;
        await Promise.all(writers);
        expect(ended.filter(({ status }) => status === "rejected")).toEqual([]);
        expect(built).toEqual(declared);
        for (const name of declared) expect(await first.getMeta(`index:${table}:${name}`)).toBe("new");
        await replaceAll(first, "newer");
        expect(built).toEqual([...declared, ...declared]);
      }, 30_000);

      //? A pooled build's lock is held by a transaction that waits for nothing Postgres knows of, so it ends neither.
      test.if(way === "postgres")(
        "builds again when Postgres ends it for a server of 4.0.0, which waits for its lock inside Postgres",
        async () => {
          const [first, second] = processes.map(({ database }) => database as PostgresDatabase);
          if (!first || !second) throw new Error("no two processes");
          const { declared, built, replaceAll } = replacing();
          const lock = `hashtext(current_schema() || 'akan:index:${declared[0]}')`;
          let replaced: Promise<void> | undefined;
          let earlier: Promise<unknown> | undefined;
          await first.transaction(async () => {
            await first.getConnection().execute(`UPDATE "${table}" SET "title" = "title" WHERE false`);
            replaced = Bun.sleep(0).then(async () => await replaceAll(second, "again"));
            await Bun.sleep(200);
            earlier = Bun.sleep(0).then(async () => {
              const { url } = direct.database.config as { url: string };
              const session = postgres(url, { max: 1 });
              //? It looks for a deadlock once, before the build waits for it, so that the build is the one that is ended.
              await session.unsafe(`SET deadlock_timeout = '10ms'`);
              await session.unsafe(`SELECT pg_advisory_lock(${lock})`);
              await session.end();
            });
            await Bun.sleep(200);
          });
          await Promise.all([replaced, earlier]);
          expect(built).toEqual([declared[0], ...declared]);
        },
        30_000,
      );

      test("waits for a server of 4.0.0, which locks only the one of the table's indexes it builds", async () => {
        const [first, second] = processes.map(({ database }) => database as PostgresDatabase);
        if (!first || !second) throw new Error("no two processes");
        const { declared, built, replaceAll } = replacing();
        let replaced: Promise<void> | undefined;
        await first.transaction(async () => {
          const lock = `hashtext(current_schema() || 'akan:index:${declared[1]}')`;
          await first.getConnection().execute(`SELECT pg_advisory_xact_lock(${lock})`);
          replaced = Bun.sleep(0).then(async () => await replaceAll(second, "newest"));
          await Bun.sleep(300);
          expect(built).toEqual([]);
        });
        await replaced;
        expect(built).toEqual(declared);
      });
    },
  );
