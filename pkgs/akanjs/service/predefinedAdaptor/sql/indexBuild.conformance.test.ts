import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import type { PostgresDatabase } from "../database.adaptor";
import { PostgresIndexLock } from "./PostgresIndexLock";

const usualTimes = { ...PostgresIndexLock.times };

for (const way of ["postgres", "pooler"] as const)
  describe.if(ConformanceEnv.has("index build", "postgres") && ConformanceEnv.has("index build", way))(
    `an index two processes build (${way})`,
    () => {
      const table = ConformanceEnv.uniqueName("built");
      let direct: SqlDriver;
      let processes: SqlDriver[] = [];
      let first: PostgresDatabase;
      let second: PostgresDatabase;
      let through: string;
      //? In the schema of the processes and not through the pooler, which has three connections in all.
      let outside: Sql;

      beforeAll(async () => {
        direct = await ConformanceEnv.openSqlDriver("postgres");
        const { url } = direct.database.config as { url: string };
        through = way === "pooler" ? (ConformanceEnv.url("pooler") as string) : url;
        processes = [await direct.through(through), await direct.through(through)];
        [first, second] = processes.map(({ database }) => database as PostgresDatabase) as [
          PostgresDatabase,
          PostgresDatabase,
        ];
        outside = postgres(way === "pooler" ? (ConformanceEnv.url("postgres") as string) : url, {
          max: 4,
          onnotice: () => undefined,
        });
        await outside.unsafe(`CREATE TABLE "${table}" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
      });

      afterEach(() => {
        Object.assign(PostgresIndexLock.times, usualTimes);
      });

      afterAll(async () => {
        await outside.unsafe(`DROP TABLE IF EXISTS "${table}"`);
        await outside.end();
        for (const { close } of processes) await close();
        await direct.close();
      });

      const building = (name: string, { on = table, replace = false } = {}) => {
        const built: string[] = [];
        const build = async (database: PostgresDatabase) =>
          await database.buildIndexConcurrently({
            name,
            next: `${name}_next`,
            create: (index) => {
              built.push(index);
              return `CREATE INDEX CONCURRENTLY "${index}" ON "${on}" ("title")`;
            },
            replace,
          });
        return { built, build };
      };

      /** Holds back a build of an index on the table for as long as `during` runs. */
      const holdingBack = async (during: () => Promise<void>) => {
        await outside.begin(async (transaction) => {
          await transaction.unsafe(`UPDATE "${table}" SET "title" = "title" WHERE false`);
          await during();
        });
      };

      /** Reads the table as a backup does. The last step of a build waits for those that began before that step. */
      const reporting = async (during: () => Promise<void>) => {
        await outside.begin("isolation level repeatable read", async (transaction) => {
          await transaction.unsafe(`SELECT count(*) FROM "${table}"`);
          await during();
        });
      };

      const lockOf = (name: string) => `hashtext(current_schema() || 'akan:index:${name}')`;

      test("is built by one of them, and the other finds it, though a build waits for every statement begun before", async () => {
        const name = `${table}_idx`;
        const { built, build } = building(name);
        let builds: Promise<void>[] = [];
        await holdingBack(async () => {
          builds = [first, second].map(build);
          await Bun.sleep(300);
        });
        await Promise.all(builds);
        expect(built).toEqual([name]);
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
        const ended = await Promise.allSettled(
          [first, second].map(async (database) => await replaceAll(database, "new")),
        );
        isBuilding = false;
        await Promise.all(writers);
        expect(ended.filter(({ status }) => status === "rejected")).toEqual([]);
        expect(built).toEqual(declared);
        for (const name of declared) expect(await first.getMeta(`index:${table}:${name}`)).toBe("new");
        await replaceAll(first, "newer");
        expect(built).toEqual([...declared, ...declared]);
      }, 30_000);

      test("gives way to a server of 4.0.0 that waits for one of the table's indexes, and builds them all once more", async () => {
        const { declared, built, replaceAll } = replacing();
        const earlier = postgres(through, { max: 1, prepare: false });
        let ends: Promise<unknown>[] = [];
        await holdingBack(async () => {
          ends = [replaceAll(second, "again")];
          await Bun.sleep(300);
          ends.push(
            earlier.begin(async (session) => {
              //? It looks for a deadlock once, before the build waits for it, so that Postgres does not end this one.
              if (way === "postgres") await session.unsafe(`SET LOCAL deadlock_timeout = '10ms'`);
              await session.unsafe(`SELECT pg_advisory_lock(${lockOf(declared[1] as string)})`);
              await session.unsafe(`SELECT pg_advisory_unlock(${lockOf(declared[1] as string)})`);
            }),
          );
          await Bun.sleep(300);
        });
        await Promise.all(ends);
        await earlier.end();
        expect(built).toEqual([declared[0] as string, ...declared]);
      }, 30_000);

      test("waits for a server of 4.0.0, which locks only the one of the table's indexes it builds", async () => {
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

      test("gives way to a server of 4.0.0, whose wait for the lock is what the build waits for", async () => {
        const name = `${table}_beside`;
        const { built, build } = building(name, { replace: true });
        const events: string[] = [];
        let ends: Promise<unknown>[] = [];
        const earlier = postgres(through, { max: 1, prepare: false });
        await holdingBack(async () => {
          ends = [build(first).then(() => events.push("built"))];
          await Bun.sleep(300);
          ends.push(
            earlier.begin(async (session) => {
              //? It looks for a deadlock once, before the build waits for it, so that Postgres does not end this one.
              if (way === "postgres") await session.unsafe(`SET LOCAL deadlock_timeout = '10ms'`);
              await session.unsafe(`SELECT pg_advisory_lock(${lockOf(name)})`);
              events.push("earlier");
              await session.unsafe(`SELECT pg_advisory_unlock(${lockOf(name)})`);
            }),
          );
          await Bun.sleep(300);
        });
        await Promise.all(ends);
        await earlier.end();
        expect(events).toEqual(["earlier", "built"]);
        expect(built).toEqual([`${name}_next`, `${name}_next`]);
        expect(await first.hasValidIndex(name)).toBe(true);
        expect(await first.hasValidIndex(`${name}_next`)).toBe(false);
      }, 20_000);

      test("says whom it waits for, and is not built anew for a long report", async () => {
        PostgresIndexLock.times.tell = 400;
        const name = `${table}_told`;
        const { built, build } = building(name);
        const warned = [first, second].map(({ logger }) => spyOn(logger, "warn").mockImplementation(() => undefined));
        const said = (at: number) => warned[at]?.mock.calls.map(([text]) => String(text)) ?? [];
        let builds: Promise<void>[] = [];
        let pid = 0;
        await outside.begin("isolation level repeatable read", async (report) => {
          const [row] = await report.unsafe(`SELECT pg_backend_pid() AS "pid"`);
          pid = Number(row?.pid);
          builds = [build(first)];
          await Bun.sleep(300);
          builds.push(build(second));
          await Bun.sleep(2_500);
        });
        await Promise.all(builds);
        for (const at of [0, 1]) {
          expect(said(at)).toHaveLength(1);
          expect(said(at)[0]).toMatch(new RegExp(`${name} has waited \\d+ s for process ${pid} of Postgres \\(`));
        }
        expect(built).toEqual([name]);
        for (const spy of warned) spy.mockRestore();
      }, 20_000);

      test("takes the old one's place while a report reads the table, and nobody else waits for that report", async () => {
        const name = `${table}_swapped`;
        const { built, build } = building(name, { replace: true });
        await outside.unsafe(`CREATE INDEX "${name}" ON "${table}" ("id")`);
        const definition = async () =>
          (await outside.unsafe(`SELECT pg_get_indexdef('"${name}"'::regclass) AS "is"`))[0]?.is as string;
        let isBuilt = false;
        let replaced: Promise<void> | undefined;
        let reported: Promise<void> | undefined;
        await reporting(async () => {
          replaced = build(first).then(() => {
            isBuilt = true;
          });
          await Bun.sleep(300);
          const { promise: read, resolve: hasRead } = Promise.withResolvers<void>();
          reported = reporting(async () => {
            hasRead();
            while (!(await definition()).includes("title")) await Bun.sleep(20);
            await Bun.sleep(200);
            const from = performance.now();
            await outside.unsafe(`INSERT INTO "${table}" ("title") VALUES ('written meanwhile')`);
            expect(performance.now() - from).toBeLessThan(1_000);
            expect(isBuilt).toBe(false);
          });
          await read;
        });
        await reported;
        await replaced;
        expect(built).toEqual([`${name}_next`]);
        expect(await first.hasValidIndex(name)).toBe(true);
      }, 20_000);

      test("is built though its lock stays on a connection that a pooled server of 4.0.0 used", async () => {
        Object.assign(PostgresIndexLock.times, { look: 50, abandoned: 400 });
        const name = `${table}_left`;
        const { built, build } = building(name);
        const warn = spyOn(first.logger, "warn").mockImplementation(() => undefined);
        const left = postgres(way === "pooler" ? (ConformanceEnv.url("postgres") as string) : through, { max: 1 });
        await left.unsafe(`SELECT pg_advisory_lock(${lockOf(name)})`);
        const ended = build(first);
        await Bun.sleep(1_500);
        //? Without a pooler the connection is the other server's own, which may be busy elsewhere.
        expect(built).toEqual(way === "pooler" ? [name] : []);
        await left.end();
        await ended;
        expect(built).toEqual([name]);
        expect(warn).toHaveBeenCalledTimes(way === "pooler" ? 1 : 0);
        warn.mockRestore();
      }, 20_000);

      test("is one of more than the pooler has connections for", async () => {
        PostgresIndexLock.times.starved = 300;
        const tables = Array.from({ length: 8 }, (_, n) => `${table}_${n}`);
        for (const one of tables)
          await outside.unsafe(`CREATE TABLE "${one}" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
        const all = tables.map((on) => ({ name: `${on}_idx`, ...building(`${on}_idx`, { on }) }));
        await Promise.all([first, second].flatMap((database) => all.map(async ({ build }) => await build(database))));
        for (const { name, built } of all) {
          expect(built).toEqual([name]);
          expect(await first.hasValidIndex(name)).toBe(true);
        }
        for (const one of tables) await outside.unsafe(`DROP TABLE "${one}"`);
      }, 30_000);
    },
  );
