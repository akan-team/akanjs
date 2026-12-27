import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "../../../pkgs/akanjs/test/until";
import { Neighbour } from "./Neighbour";
import { OutageApp } from "./OutageApp";
import { areOutagesTried, Opened, outageTimeoutMs, timesOf } from "./OutageCases";
import { Traffic } from "./Traffic";

setDefaultTimeout(outageTimeoutMs);
const hangTimeoutMs = 4_000;

describe.if(areOutagesTried)("Postgres goes away and comes back", () => {
  const opened = new Opened();
  let postgres: Neighbour;
  let redis: Neighbour;
  let app: OutageApp;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([
      opened.add(Neighbour.open("postgres")),
      opened.add(Neighbour.open("redis")),
    ]);
    const env = { POSTGRES_URL: postgres.url, REDIS_URI: redis.url };
    app = await opened.add(OutageApp.start({ mode: "cluster", replicas: 2, hangTimeoutMs, env }));
  });
  afterAll(async () => await opened.close());

  /** Each job that was taken ran to its end once, and none was given up. */
  const expectJobsDone = async (traffic: Traffic) => {
    const taken = traffic.of("job").filter(({ status }) => status === 200);
    const done = async () => {
      const runs = await app.runs();
      return taken.filter(({ n }) => runs.some(({ what }) => what === `done job${n}`)).length;
    };
    await until(async () => (await done()) === taken.length, 20_000);
    const runs = (await app.runs()).map(({ what }) => what);
    expect(runs.filter((what) => what.startsWith("failed"))).toEqual([]);
    expect(taken.filter(({ n }) => runs.filter((what) => what === `done job${n}`).length !== 1)).toEqual([]);
  };
  const storedNotes = async () => new Set(await app.titles("written"));

  test("stopped: what needs it is refused at once, jobs wait, and all goes on by itself", async () => {
    const live = await app.listen("outageNoteLiveOnShelf", ["live"]);
    const logged = await app.logFromNow();
    const traffic = new Traffic(app, ["ping", "read", "write", "page", "cached", "job", "ready", "health"]);
    await Bun.sleep(1_000);
    await postgres.stop();
    const from = performance.now();
    await Bun.sleep(5_000);
    const to = performance.now();
    await postgres.start();
    const back = performance.now();
    await Bun.sleep(3_000);
    await traffic.stop();

    const away = { from, to };
    for (const call of ["read", "write"] as const)
      expect(traffic.answers(call, away)).toEqual(["503 databaseUnreachable"]);
    expect(traffic.answers("page", away)).toEqual(["503"]);
    for (const call of ["read", "write", "page"] as const) {
      expect(traffic.slowestMs(call, away)).toBeLessThan(2_000);
      expect(traffic.servedAfterMs(call, back)).toBeLessThan(2_000);
    }
    //? A restart would not bring Postgres back, so nothing that restarts a server may be told that this one is ill.
    for (const call of ["ping", "cached", "job", "ready", "health"] as const)
      expect(traffic.answers(call)).toEqual(["200"]);

    const stored = await storedNotes();
    const wrong = traffic.of("write").filter(({ status, n }) => (status === 200) !== stored.has(`note${n}`));
    expect(wrong).toEqual([]);
    await expectJobsDone(traffic);

    await app.addNote("after the outage", "live");
    await until(() => JSON.stringify(live.frames).includes("after the outage"));
    live.close();

    const log = await logged();
    for (const line of [/Postgres cannot be reached/, /Postgres is reached again/]) {
      expect(timesOf(log, line)).toBeGreaterThanOrEqual(1);
      expect(timesOf(log, line)).toBeLessThanOrEqual(6);
    }
    expect(timesOf(log, / at .+\.tsx?:\d+:\d+/)).toBe(0);
  });

  test("hung: nobody waits longer than the time that is set, and what may be stored is told apart", async () => {
    const traffic = new Traffic(app, ["ping", "read", "write", "page", "ready", "health"]);
    await Bun.sleep(1_000);
    await postgres.pause();
    const from = performance.now();
    await Bun.sleep(hangTimeoutMs + 6_000);
    const to = performance.now();
    await postgres.resume();
    const back = performance.now();
    await Bun.sleep(3_000);
    await traffic.stop();

    //? The call that tries whether Postgres is back may be served as it comes back.
    const reads = traffic.of("read", { from, to }).filter(({ at, ms }) => at + ms < to);
    expect(new Set(reads.map(({ status, code }) => `${status} ${code}`))).toEqual(new Set(["503 databaseUnreachable"]));
    const calls = ["read", "write", "page"] as const;
    for (const call of calls) {
      expect(traffic.slowestMs(call)).toBeLessThan(hangTimeoutMs + 3_000);
      expect(traffic.servedAfterMs(call, back)).toBeLessThan(2_000);
    }
    //? Once it counts as away, only the call each of the two replicas tries it with waits.
    const later = calls.flatMap((call) => traffic.of(call, { from: from + hangTimeoutMs + 3_000, to }));
    expect(later.filter(({ ms }) => ms > 2_000).length).toBeLessThanOrEqual(2);
    for (const call of ["ping", "ready", "health"] as const) expect(traffic.answers(call)).toEqual(["200"]);

    const stored = await storedNotes();
    const writes = traffic.of("write");
    expect(writes.filter(({ status, n }) => status === 200 && !stored.has(`note${n}`))).toEqual([]);
    expect(writes.filter(({ code, n }) => code === "databaseUnreachable" && stored.has(`note${n}`))).toEqual([]);
  });

  test("gives out no more connections: the app is served by those it has", async () => {
    await postgres.run(
      "sh",
      "-c",
      `for i in $(seq ${Neighbour.connections + 5}); do psql -U akan -d akan -c "select pg_sleep(6)" >/dev/null 2>&1 & done; sleep 1`,
    );
    const pairs = Array.from(
      { length: 12 },
      async (_, n) => await app.ask("/api/outageNote/addNotePair", { body: { title: `pair${n}`, pauseMs: 100 } }),
    );
    const answers = (await Promise.all(pairs)).map(({ status, text }) =>
      status === 200 ? "200" : `${status} ${text}`,
    );
    expect(answers).toEqual(pairs.map(() => "200"));
    expect(await app.titles("pairs")).toHaveLength(2 * pairs.length);
  });

  test("away as the app starts: its replicas try again until they are ready", async () => {
    expect(await app.stop()).toBe(0);
    await postgres.stop({ atOnce: true });
    app.boot();
    await Bun.sleep(5_000);
    expect((await app.ask("/_akan/app/ready")).status).not.toBe(200);
    await postgres.start();
    expect(await app.untilReady(30_000)).toBeLessThan(20_000);
    expect((await app.addNote("after the start", "live")).status).toBe(200);
  });
});
