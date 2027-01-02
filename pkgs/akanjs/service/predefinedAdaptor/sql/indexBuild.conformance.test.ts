import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { until } from "../../../test/until";
import type { PostgresDatabase } from "../database.adaptor";
import { PostgresIndexLock } from "./PostgresIndexLock";
import { type PostgresSend, PostgresTransaction } from "./PostgresTransaction";
import { PostgresWaits } from "./PostgresWaits";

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

      const locksLeft = async (name: string) =>
        (
          await outside.unsafe(
            `SELECT 1 FROM pg_locks WHERE "locktype" = 'advisory' AND "objid" = (${lockOf(name)}::bigint & 4294967295)::oid`,
          )
        ).length;

      //? Longer than Postgres lets a statement wait before it looks for a deadlock, where a case makes that short.
      /** Until a statement that `text` is in has run for a tenth of a second and waits, in Postgres, for `what`. */
      const untilWaits = async (text: string, what: "virtualxid" | "relation" | "advisory" | "PgSleep") => {
        const waiting = `SELECT 1 FROM pg_stat_activity WHERE "wait_event" = $2 AND strpos("query", $1) > 0
          AND clock_timestamp() - "query_start" > interval '100 ms'`;
        while (!(await outside.unsafe(waiting, [text, what])).length) await Bun.sleep(10);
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
          await untilWaits(`"${name}"`, "virtualxid");
          await Bun.sleep(300);
        });
        await Promise.all(builds);
        expect(built).toEqual([name]);
        expect(await second.hasValidIndex(name)).toBe(true);
      });

      test("is looked after several times before Postgres ends one of two that wait for each other", async () => {
        const [row] = await outside.unsafe(
          `SELECT "setting"::int AS "ms" FROM pg_settings WHERE "name" = 'deadlock_timeout'`,
        );
        expect(PostgresIndexLock.times.look * 4).toBeLessThan(Number(row?.ms));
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
          await untilWaits(`"${declared[0]}_next"`, "virtualxid");
          ends.push(
            earlier.begin(async (session) => {
              //? It looks for a deadlock once, before the build waits for it, so that Postgres does not end this one.
              if (way === "postgres") await session.unsafe(`SET LOCAL deadlock_timeout = '10ms'`);
              await session.unsafe(`SELECT pg_advisory_lock(${lockOf(declared[1] as string)})`);
              await session.unsafe(`SELECT pg_advisory_unlock(${lockOf(declared[1] as string)})`);
            }),
          );
          await untilWaits(`pg_advisory_lock(${lockOf(declared[1] as string)})`, "advisory");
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

      test("is dropped once a server of 4.0.0 has built another of the table's indexes", async () => {
        const [spare, declared] = [`${table}_spare`, `${table}_declared`];
        await outside.unsafe(`CREATE INDEX "${spare}" ON "${table}" ("title")`);
        let dropped: Promise<void> | undefined;
        await first.transaction(async () => {
          const lock = `hashtext(current_schema() || 'akan:index:${declared}')`;
          await first.getConnection().execute(`SELECT pg_advisory_xact_lock(${lock})`);
          dropped = Bun.sleep(0).then(async () => await second.dropIndexConcurrently(spare, table, [declared]));
          await Bun.sleep(300);
          expect(await first.hasValidIndex(spare)).toBe(true);
        });
        await dropped;
        expect(await first.hasValidIndex(spare)).toBe(false);
      });

      test("gives way to a server of 4.0.0, whose wait for the lock is what the build waits for", async () => {
        const name = `${table}_beside`;
        const { built, build } = building(name, { replace: true });
        const events: string[] = [];
        let ends: Promise<unknown>[] = [];
        const earlier = postgres(through, { max: 1, prepare: false });
        await holdingBack(async () => {
          ends = [build(first).then(() => events.push("built"))];
          await untilWaits(`"${name}_next"`, "virtualxid");
          ends.push(
            earlier.begin(async (session) => {
              //? It looks for a deadlock once, before the build waits for it, so that Postgres does not end this one.
              if (way === "postgres") await session.unsafe(`SET LOCAL deadlock_timeout = '10ms'`);
              await session.unsafe(`SELECT pg_advisory_lock(${lockOf(name)})`);
              events.push("earlier");
              await session.unsafe(`SELECT pg_advisory_unlock(${lockOf(name)})`);
            }),
          );
          await untilWaits(`pg_advisory_lock(${lockOf(name)})`, "advisory");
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
          await untilWaits(`"${name}"`, "virtualxid");
          builds.push(build(second));
          while (![0, 1].every((at) => said(at).length)) await Bun.sleep(20);
          await Bun.sleep(1_000);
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
          await untilWaits(`"${name}_next"`, "virtualxid");
          const { promise: read, resolve: hasRead } = Promise.withResolvers<void>();
          reported = reporting(async () => {
            hasRead();
            while (!(await definition()).includes("title")) await Bun.sleep(20);
            await untilWaits(`DROP INDEX CONCURRENTLY IF EXISTS "${name}_next"`, "virtualxid");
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
        //? Without a pooler the connection is the other server's own, which may be busy elsewhere.
        await (way === "pooler" ? ended : Bun.sleep(1_500));
        expect(built).toEqual(way === "pooler" ? [name] : []);
        await left.end();
        await ended;
        expect(built).toEqual([name]);
        expect(warn).toHaveBeenCalledTimes(way === "pooler" ? 1 : 0);
        warn.mockRestore();
      }, 20_000);

      test("is not waited for once it is the wanted one, whoever has the lock of its table", async () => {
        const { declared, built, replaceAll } = replacing();
        await replaceAll(first, "new");
        await outside.begin(async (holder) => {
          await holder.unsafe(`SELECT pg_advisory_xact_lock(${lockOf(declared[0] ?? "")})`);
          await replaceAll(second, "new");
        });
        expect(built).toEqual(declared);
      }, 10_000);

      test.if(way === "postgres")(
        "ends what a connection does now, not what it did at the look before",
        async () => {
          const [builder, left] = [postgres(through, { max: 1 }), postgres(through, { max: 1 })];
          const lock = lockOf(`${table}_looked`);
          await outside.begin(async (holder) => {
            const ask = async (text: string) => [...(await holder.unsafe(text))];
            const worker = { holder: 1, id: "looked", isBound: false };
            await left.unsafe(`SELECT pg_advisory_lock(${lock})`);
            const work = builder.unsafe(PostgresWaits.marked("SELECT pg_sleep(1)", worker)).execute();
            await untilWaits("pg_sleep(1)", "PgSleep");
            const [idle] = (await PostgresWaits.ofLocks(ask, [lock])).idle;
            expect((await PostgresWaits.ofWorker(ask, worker, [lock])).first).toHaveLength(1);
            await work;
            const others = [builder, left].map((one, at) =>
              one.unsafe(`SELECT pg_sleep(${at + 2}) IS NULL AS "is"`).execute(),
            );
            for (const seconds of [2, 3]) await untilWaits(`pg_sleep(${seconds})`, "PgSleep");
            await PostgresWaits.cancel(ask, worker);
            expect(await PostgresWaits.dismiss(ask, idle ?? 0)).toBe(false);
            expect((await Promise.all(others)).map(([row]) => row?.is)).toEqual([false, false]);
          });
          for (const one of [builder, left]) await one.end();
        },
        10_000,
      );

      test("is built though the connection with its lock ends once the index is there", async () => {
        const name = `${table}_ended`;
        const { built, build } = building(name);
        const onOne = PostgresTransaction.onOne.bind(PostgresTransaction);
        const working = spyOn(PostgresTransaction, "onOne").mockImplementationOnce((async (
          ...work: Parameters<typeof onOne>
        ) => {
          const outcome = await onOne(...work);
          await outside.unsafe(
            `SELECT pg_terminate_backend("pid") FROM pg_locks WHERE "locktype" = 'advisory' AND "objid" = (${lockOf(name)}::bigint & 4294967295)::oid`,
          );
          //? The lock's connection is heard to have ended before the build is.
          await Bun.sleep(100);
          return outcome;
        }) as typeof onOne);
        await build(first).finally(() => working.mockRestore());
        expect(built).toEqual([name]);
        expect(await first.hasValidIndex(name)).toBe(true);
        expect(await locksLeft(name)).toBe(0);
      });

      describe.if(way === "pooler")("on the connections others leave", () => {
        const poolerTimeoutMs = 1_500;
        const longerThanThat = 5_000;
        let tight: SqlDriver[] = [];
        let warned: string[] = [];

        beforeEach(async () => {
          PostgresIndexLock.times.starved = 300;
          tight = [
            await direct.through(through, { poolerTimeoutMs }),
            await direct.through(through, { poolerTimeoutMs }),
          ];
          warned = [];
          for (const { database } of tight)
            (database as PostgresDatabase).logger.warn = (text) => void warned.push(String(text));
        });

        afterEach(async () => {
          for (const { close } of tight) await close();
        });

        /** Runs `during` while others keep `count` of the pooler's three connections. */
        const keeping = async (count: number, during: () => Promise<void>) => {
          const others = postgres(through, { max: count, prepare: false });
          const { promise: over, resolve: end } = Promise.withResolvers<void>();
          const kept: Promise<unknown>[] = [];
          for (let n = 0; n < count; n++)
            await new Promise<void>((resolve, reject) => {
              const keep = others.begin(async (transaction) => {
                await transaction.unsafe("SELECT 1");
                resolve();
                await over;
              });
              keep.catch(reject);
              kept.push(keep);
            });
          await during().finally(end);
          await Promise.all(kept);
          await others.end();
        };

        for (const [count, left] of [
          [1, "two"],
          [2, "one"],
        ] as const)
          test(`is built over ${left}, however long that takes, and nothing else is refused for it`, async () => {
            const name = `${table}_${left}`;
            const { built, build } = building(name);
            const database = tight[0]?.database as PostgresDatabase;
            await keeping(count, async () => {
              let ended: Promise<void> | undefined;
              let read: Promise<unknown> | undefined;
              await holdingBack(async () => {
                ended = build(database);
                while (!built.length) await Bun.sleep(20);
                read = database.getConnection().prepare("SELECT 1 AS n").get();
                await Bun.sleep(longerThanThat);
              });
              await ended;
              expect(await read).toEqual({ n: 1 });
            });
            expect(built).toEqual([name]);
            expect(await first.hasValidIndex(name)).toBe(true);
            expect(await locksLeft(name)).toBe(0);
            expect(warned).toHaveLength(count === 2 ? 1 : 0);
          }, 30_000);

        test("is built by one of two that share the only one, or put in place by both in turn", async () => {
          await keeping(2, async () => {
            for (const replace of [false, true]) {
              const name = `${table}_shared_${replace}`;
              if (replace) await outside.unsafe(`CREATE INDEX "${name}" ON "${table}" ("id")`);
              const { built, build } = building(name, { replace });
              await Promise.all(tight.map(async ({ database }) => await build(database as PostgresDatabase)));
              expect(built).toEqual(replace ? [`${name}_next`, `${name}_next`] : [name]);
              expect(await first.hasValidIndex(name)).toBe(true);
              expect(await first.hasValidIndex(`${name}_next`)).toBe(false);
              expect(await locksLeft(name)).toBe(0);
            }
          });
        }, 30_000);

        test("lets go when a server of 4.0.0 waits for its lock on the connection it needs next", async () => {
          const name = `${table}_taken`;
          const database = tight[0]?.database as PostgresDatabase;
          const earlier = postgres(through, { max: 1, prepare: false });
          await earlier.unsafe("SELECT 1");
          let waited: Promise<unknown> | undefined;
          await keeping(1, async () => {
            await database.buildIndexConcurrently({
              name,
              next: `${name}_next`,
              create: (index) => {
                waited ??= earlier.begin(async (session) => {
                  await session.unsafe(`SELECT pg_advisory_lock(${lockOf(name)})`);
                  await session.unsafe(`SELECT pg_advisory_unlock(${lockOf(name)})`);
                });
                return `CREATE INDEX CONCURRENTLY "${index}" ON "${table}" ("title")`;
              },
              replace: true,
            });
            await waited;
          });
          await earlier.end();
          expect(await first.hasValidIndex(name)).toBe(true);
          expect(await locksLeft(name)).toBe(0);
        }, 30_000);

        for (const [whose, isBusyOver] of [
          ["the connection that has it", (isHolder: boolean) => isHolder],
          ["every connection of the pooler", () => true],
        ] as const)
          test(`gives its lock back though somebody else works for seconds over ${whose}`, async () => {
            const database = tight[0]?.database as PostgresDatabase;
            await keeping(2, async () => await building(`${table}_step`).build(database));
            const name = `${table}_busy_${isBusyOver(false)}`;
            const others = postgres(through, { max: 3, prepare: false });
            await Promise.all([0, 1, 2].map(async () => await others.unsafe("SELECT pg_sleep(0.05)")));
            const { promise: allBegan, resolve: haveBegun } = Promise.withResolvers<void>();
            let begun = 0;
            const busy: Promise<boolean>[] = [];
            const giveBack = PostgresWaits.giveBack.bind(PostgresWaits);
            const giving = spyOn(PostgresWaits, "giveBack").mockImplementation(async (send, keys, pid) => {
              //? One for each connection of the pooler: the one that has the lock is kept, the others are free at once.
              //? Not before the index is there, as its build may wait for the end of a transaction that began meanwhile.
              while (busy.length < 3)
                busy.push(
                  others.begin(async (session) => {
                    const [row] = await session.unsafe("SELECT pg_backend_pid() AS pid");
                    if (++begun === 3) haveBegun();
                    await allBegan;
                    const isHolder = Number(row?.pid) === pid;
                    if (isBusyOver(isHolder)) await Bun.sleep(3_000);
                    return isHolder;
                  }) as Promise<boolean>,
                );
              await allBegan;
              return await giveBack(send, keys, pid);
            });
            await building(name)
              .build(database)
              .finally(() => giving.mockRestore());
            expect(await locksLeft(name)).toBe(0);
            expect(await Promise.all(busy)).toContain(true);
            await others.end();
          }, 30_000);

        /** Runs `work` on the pooler's connection to process `pid`. Its three are all taken by then, two until `freed`. */
        const onProcess = async (
          pid: number,
          work: (send: PostgresSend) => Promise<unknown>,
          freed: Promise<void> = Promise.resolve(),
        ) => {
          const others = postgres(through, { max: 3, prepare: false });
          const { promise: allBegan, resolve: haveBegun } = Promise.withResolvers<void>();
          let begun = 0;
          await Promise.all(
            [0, 1, 2].map(
              async () =>
                await others.begin(async (session) => {
                  const [row] = await session.unsafe("SELECT pg_backend_pid() AS pid");
                  if (++begun === 3) haveBegun();
                  await allBegan;
                  if (Number(row?.pid) === pid) await work(async (statement) => [...(await session.unsafe(statement))]);
                  else await freed;
                }),
            ),
          );
          await others.end();
        };

        for (const [which, isAnswered] of [
          ["the statement that gives its lock back", false],
          ["the connection that has its lock", true],
        ] as const)
          test(`is built though ${which} is waited for too long, and the next build frees the lock`, async () => {
            const [database, next] = tight.map((driver) => driver.database as PostgresDatabase);
            await keeping(2, async () => await building(`${table}_step`).build(database as PostgresDatabase));
            PostgresIndexLock.times.givingBack = 500;
            const name = `${table}_left_${isAnswered}`;
            const { promise: holder, resolve: begin } = Promise.withResolvers<number>();
            const { promise: allKept, resolve: keep } = Promise.withResolvers<void>();
            const { promise: freed, resolve: free } = Promise.withResolvers<void>();
            const giveBack = PostgresWaits.giveBack.bind(PostgresWaits);
            const giving = spyOn(PostgresWaits, "giveBack").mockImplementationOnce(async (send, keys, pid) => {
              begin(pid);
              await allKept;
              return isAnswered ? false : await giveBack(send, keys, pid);
            });
            let isBuilt = false;
            const build = building(name).build(database as PostgresDatabase);
            const built = build.then(() => (isBuilt = true)).finally(() => giving.mockRestore());
            const readOver = async (one?: PostgresDatabase) =>
              await one?.getConnection().prepare("SELECT 1 AS n").get();
            const keepingAll = async () => {
              const refused = expect(readOver(database)).rejects.toThrow(
                "The pooler has had no connection to Postgres",
              );
              keep();
              await until(() => isBuilt, 10_000);
              await refused;
              free();
              //? The pooler still sends what it was asked for the giving back, and that in turn: not over this connection.
              await readOver(first);
            };
            await onProcess(await holder, async () => await keepingAll().finally(free), freed);
            await built;
            expect(await first.hasValidIndex(name)).toBe(true);
            expect(await locksLeft(name)).toBe(1);
            expect(
              warned.filter((text) => text.includes(`lock of index ${name} could not be given back`)),
            ).toHaveLength(1);
            await until(async () => await readOver(database).catch(() => null));
            Object.assign(PostgresIndexLock.times, { look: 50, abandoned: 400 });
            await building(name, { replace: true }).build(next as PostgresDatabase);
            expect(await locksLeft(name)).toBe(0);
          }, 30_000);

        test("does not look for its lock any longer once the connection that had it is gone", async () => {
          const database = tight[0]?.database as PostgresDatabase;
          await keeping(2, async () => await building(`${table}_step`).build(database));
          const giveBack = PostgresWaits.giveBack.bind(PostgresWaits);
          let asked = 0;
          const giving = spyOn(PostgresWaits, "giveBack").mockImplementation(async (send, keys, pid) => {
            if (!asked++) await outside.unsafe(`SELECT pg_terminate_backend(${pid})`);
            return await giveBack(send, keys, pid);
          });
          await building(`${table}_gone`)
            .build(database)
            .finally(() => giving.mockRestore());
          //? Over the connection it has, then over two and four at once: the rounds after those ask eight and more.
          expect(asked).toBeLessThan(8);
        }, 30_000);

        test("is built though the connection that is to give its lock back ends just then", async () => {
          const database = tight[0]?.database as PostgresDatabase;
          await keeping(2, async () => await building(`${table}_step`).build(database));
          const name = `${table}_cut`;
          const giveBack = PostgresWaits.giveBack.bind(PostgresWaits);
          let asked = 0;
          const giving = spyOn(PostgresWaits, "giveBack").mockImplementation(async (send, keys, pid) => {
            if (!asked++) await send("SELECT pg_terminate_backend(pg_backend_pid())");
            return await giveBack(send, keys, pid);
          });
          await building(name)
            .build(database)
            .finally(() => giving.mockRestore());
          expect(asked).toBeGreaterThan(1);
          expect(await locksLeft(name)).toBe(0);
        }, 30_000);

        test("is refused for what its rows hold though that connection ends then, and no later statement is", async () => {
          const database = tight[0]?.database as PostgresDatabase;
          await keeping(2, async () => await building(`${table}_step`).build(database));
          const twice = `${table}_twice`;
          await outside.unsafe(
            `CREATE TABLE "${twice}" ("title" TEXT); INSERT INTO "${twice}" VALUES ('same'), ('same')`,
          );
          const giveBack = PostgresWaits.giveBack.bind(PostgresWaits);
          const giving = spyOn(PostgresWaits, "giveBack").mockImplementationOnce(async (send, keys, pid) => {
            await send("SELECT pg_terminate_backend(pg_backend_pid())");
            return await giveBack(send, keys, pid);
          });
          const build = database.buildIndexConcurrently({
            name: `${twice}_title`,
            next: `${twice}_title_next`,
            create: (index) => `CREATE UNIQUE INDEX CONCURRENTLY "${index}" ON "${twice}" ("title")`,
            replace: false,
          });
          await expect(build.finally(() => giving.mockRestore())).rejects.toThrow("could not create unique index");
          expect(await database.getConnection().prepare("SELECT 1 AS n").get()).toEqual({ n: 1 });
          expect(await locksLeft(`${twice}_title`)).toBe(0);
          await outside.unsafe(`DROP TABLE "${twice}"`);
        }, 30_000);

        test("leaves another server the lock it takes on that connection after this one gave it back", async () => {
          const database = tight[0]?.database as PostgresDatabase;
          await keeping(2, async () => await building(`${table}_step`).build(database));
          const name = `${table}_theirs`;
          const giveBack = PostgresWaits.giveBack.bind(PostgresWaits);
          let asked = 0;
          let holder = 0;
          const giving = spyOn(PostgresWaits, "giveBack").mockImplementation(async (send, keys, pid) => {
            const nth = ++asked;
            if (nth === 1) return false;
            if (nth === 2) {
              await onProcess(pid, async (over) => await giveBack(over, keys, pid));
              await onProcess(pid, async (over) => (holder = (await PostgresWaits.takeForSession(over, keys)) ?? 0));
              return true;
            }
            //? The other of the first round, which waits in the pooler past the end of that round.
            if (nth === 3) await Bun.sleep(1_500);
            return await giveBack(send, keys, pid);
          });
          await building(name)
            .build(database)
            .finally(() => giving.mockRestore());
          expect(holder).toBeGreaterThan(0);
          expect(await locksLeft(name)).toBe(1);
          await onProcess(holder, async (over) => await giveBack(over, [lockOf(name)], holder));
          expect(await locksLeft(name)).toBe(0);
        }, 30_000);

        test("does not give way to what somebody else does over the connection that has its lock", async () => {
          const database = tight[0]?.database as PostgresDatabase;
          await keeping(2, async () => await building(`${table}_narrow`).build(database));
          const name = `${table}_lent`;
          const reader = postgres(through, { max: 1, prepare: false });
          await reader.unsafe("SELECT 1");
          const reading = `SELECT count(*), pg_sleep(3) FROM "${table}"`;
          const built: string[] = [];
          let read: Promise<unknown> | undefined;
          let build: Promise<unknown> | undefined;
          //? A build that is over before the read began leaves the lock to a connection that is busy for seconds more.
          await holdingBack(async () => {
            build = database.buildIndexConcurrently({
              name,
              next: `${name}_next`,
              create: (index) => {
                built.push(index);
                read ??= reader.unsafe(reading).execute();
                return `CREATE INDEX CONCURRENTLY "${index}" ON "${table}" ("title")`;
              },
              replace: false,
            });
            await untilWaits(reading, "PgSleep");
          });
          await build;
          await read;
          await reader.end();
          expect(built).toEqual([name]);
          expect(warned).toHaveLength(1);
          expect(await locksLeft(name)).toBe(0);
        }, 30_000);

        test("is built though the only one keeps a lock that a killed server left there", async () => {
          Object.assign(PostgresIndexLock.times, { look: 50, abandoned: 400 });
          const name = `${table}_killed`;
          const { built, build } = building(name);
          await keeping(2, async () => {
            const killed = postgres(through, { max: 1, prepare: false });
            await killed.unsafe(`SELECT pg_advisory_lock(${lockOf(name)})`);
            await killed.end();
            await build(tight[0]?.database as PostgresDatabase);
          });
          expect(built).toEqual([name]);
          expect(await locksLeft(name)).toBe(0);
        }, 30_000);
      });

      test("gives way to another build of its table that waits for it, and goes on as before", async () => {
        PostgresIndexLock.times.look = 100;
        const name = `${table}_met`;
        const { built, build } = building(name);
        const warned: string[] = [];
        const warning = spyOn(first.logger, "warn").mockImplementation((text: string) => void warned.push(text));
        const ends: Promise<unknown>[] = [];
        await holdingBack(async () => {
          ends.push(build(first));
          await untilWaits(`"${name}"`, "virtualxid");
          //? The client sends a statement once somebody waits for its answer, or by `execute`.
          ends.push(outside.unsafe(`CREATE INDEX CONCURRENTLY "${table}_other" ON "${table}" ("title")`).execute());
          await untilWaits(`"${table}_other"`, "relation");
        });
        await Promise.all(ends);
        warning.mockRestore();
        //? Twice on a slow machine, where the build begun again meets the other one once more.
        expect(warned.length).toBeWithin(1, 3);
        for (const text of warned) expect(text).toContain(`Index ${name} gives way to a server that waits for it`);
        //? One that gives way while what an earlier build left is dropped has not begun to build.
        expect(built.length).toBeWithin(2, warned.length + 2);
        expect(new Set(built)).toEqual(new Set([name]));
        expect(await first.hasValidIndex(name)).toBe(true);
        expect(await first.hasValidIndex(`${table}_other`)).toBe(true);
      }, 20_000);

      test("does not wait for its own lock, however often it is looked after", async () => {
        PostgresIndexLock.times.look = 0;
        const warned: string[] = [];
        const warning = spyOn(first.logger, "warn").mockImplementation((text: string) => void warned.push(text));
        for (let n = 0; n < 20; n++) {
          const { built, build } = building(`${table}_own_${n}`);
          await build(first);
          expect(built).toHaveLength(1);
        }
        warning.mockRestore();
        expect(warned).toEqual([]);
      }, 30_000);

      test("is one of more than the pooler has connections for", async () => {
        PostgresIndexLock.times.starved = 300;
        const tables = Array.from({ length: 8 }, (_, n) => `${table}_${n}`);
        for (const one of tables)
          await outside.unsafe(`CREATE TABLE "${one}" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
        const all = tables.map((on) => ({ name: `${on}_idx`, ...building(`${on}_idx`, { on }) }));
        const warned: string[] = [];
        const warnings = [first, second].map(({ logger }) =>
          spyOn(logger, "warn").mockImplementation((text: string) => void warned.push(text)),
        );
        await Promise.all([first, second].flatMap((database) => all.map(async ({ build }) => await build(database))));
        for (const warning of warnings) warning.mockRestore();
        //? Not that each was asked for once: a statement the pooler found no connection for is sent again over one.
        for (const { name, built } of all) {
          expect(new Set(built)).toEqual(new Set([name]));
          expect(await first.hasValidIndex(name)).toBe(true);
          expect(await locksLeft(name)).toBe(0);
        }
        const standing = await outside.unsafe(
          `SELECT count(*)::int AS "count" FROM pg_index WHERE NOT indisprimary AND indrelid = ANY($1::text[]::regclass[])`,
          [tables.map((one) => `"${one}"`)],
        );
        expect(standing[0]?.count).toBe(tables.length);
        expect(warned.filter((text) => text.includes("gives way"))).toEqual([]);
        for (const one of tables) await outside.unsafe(`DROP TABLE "${one}"`);
      }, 30_000);
    },
  );
