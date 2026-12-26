import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "../../../pkgs/akanjs/test/until";
import { Neighbour } from "./Neighbour";
import { OutageApp } from "./OutageApp";
import { areOutagesTried, Opened, outageTimeoutMs, timesOf } from "./OutageCases";
import { Traffic } from "./Traffic";

setDefaultTimeout(outageTimeoutMs);

describe.if(areOutagesTried)("Redis goes away and comes back", () => {
  const opened = new Opened();
  let redis: Neighbour;
  let app: OutageApp;

  beforeAll(async () => {
    redis = await opened.add(Neighbour.open("redis"));
    app = await opened.add(OutageApp.start({ mode: "multiple", replicas: 2, env: { REDIS_URI: redis.url } }));
  });
  afterAll(async () => await opened.close());

  const outages: Record<string, { leave: () => Promise<void>; comeBack: () => Promise<void> }> = {
    stopped: { leave: async () => await redis.stop(), comeBack: async () => await redis.start() },
    "back with nothing it held": {
      leave: async () => await redis.stop({ atOnce: true }),
      comeBack: async () => await redis.startEmpty(),
    },
    hung: { leave: async () => await redis.pause(), comeBack: async () => await redis.resume() },
  };

  test.each(Object.entries(outages))(
    "%s: calls go on without it, and all it carried is back by itself",
    async (how, outage) => {
      //? Enough of each that both replicas hold some.
      const listen = async (key: string, room: string) =>
        await Promise.all(Array.from({ length: 4 }, async () => await app.listen(key, [room])));
      const tabs = [...(await listen("outageNoteLiveOnShelf", "live")), ...(await listen("heardOutage", "room"))];
      await until(() => tabs.every(({ frames }) => frames.length));
      const tell = async (text: string) => {
        expect((await app.addNote(text, "live")).status).toBe(200);
        expect((await app.ask("/api/outageNote/tellOutage", { body: { room: "room", text } })).status).toBe(200);
      };
      const logged = await app.logFromNow();
      const traffic = new Traffic(app, ["ping", "read", "write", "page", "cached", "keep", "job", "ready", "health"]);
      await Bun.sleep(1_000);
      await outage.leave();
      const from = performance.now();
      const events = Array.from({ length: 6 }, (_, n) => `${how}, event ${n}`);
      for (const event of events) await Promise.all([tell(event), Bun.sleep(1_000)]);
      const to = performance.now();
      await outage.comeBack();
      const back = performance.now();
      await Bun.sleep(5_000);
      await traffic.stop();

      for (const call of ["ping", "read", "write", "page", "cached", "ready", "health"] as const) {
        expect(traffic.answers(call)).toEqual(["200"]);
        expect(traffic.slowestMs(call)).toBeLessThan(5_000);
      }
      const refused = ["503 databaseUnanswered", "503 databaseUnreachable"];
      for (const call of ["keep", "job"] as const) {
        expect(traffic.answers(call, { from, to }).filter((answer) => !refused.includes(answer))).toEqual([]);
        expect(traffic.slowestMs(call)).toBeLessThan(5_000);
        expect(traffic.slowestMs(call, { from: from + 4_000, to })).toBeLessThan(1_000);
        expect(traffic.servedAfterMs(call, back)).toBeLessThan(4_000);
      }

      const runs = async () =>
        (await app.runs()).filter(({ what }) => /^(done|failed) /.test(what)).map(({ what }) => what);
      const taken = traffic.of("job", { from: back }).filter(({ status }) => status === 200);
      await until(async () => {
        const done = await runs();
        return taken.every(({ n }) => done.includes(`done job${n}`));
      }, 20_000);
      const ends = await runs();
      expect(ends).toEqual([...new Set(ends)]);
      expect(ends.filter((what) => what.startsWith("failed"))).toEqual([]);
      expect((await app.runs()).filter(({ what, at }) => what === "interval" && at > Date.now() - 4_000)).not.toEqual(
        [],
      );

      //? A short hang only delays events. Where one was lost between the replicas, the tab is told to read again.
      const holds = ({ frames }: (typeof tabs)[number], text: string) => JSON.stringify(frames).includes(text);
      const isToldAgain = (tab: (typeof tabs)[number]) =>
        holds(tab, '"op":"invalidate"') || tab.frames.some(({ type }) => type === "resync");
      await until(() => tabs.every((tab) => isToldAgain(tab) || events.every((event) => holds(tab, event))));
      await tell(`${how}, afterwards`);
      await until(() => tabs.every((tab) => holds(tab, `${how}, afterwards`)));
      for (const tab of tabs) tab.close();
      for (const line of [/Redis does not answer; what needs it/, /Redis answers again/])
        expect(timesOf(await logged(), line)).toBeWithin(1, 5);
    },
  );

  test("a call under an idempotency key whose answer could not be kept is not run again once Redis is back", async () => {
    const headers = { "idempotency-key": crypto.randomUUID() };
    const call = async () =>
      await app.ask("/api/outageNote/addNoteOnce", { body: { title: "only one", workMs: 1_500 }, headers });
    const first = call();
    await until(async () => (await app.titles("once")).includes("only one"));
    await redis.stop();
    expect((await first).status).toBe(200);
    await redis.start();
    //? A replica that has not reached Redis again runs a repeat without its claim, so both have to have.
    const isReached = async () => {
      const kept = Array.from({ length: 10 }, async (_, n) => {
        return await app.ask("/api/outageNote/keepNote", { body: { key: `reached${n}`, value: "kept" } });
      });
      return (await Promise.all(kept)).every(({ status }) => status === 200);
    };
    await until(isReached, 15_000, 100);
    await until(async () => (await call()).text.includes("base.error.alreadyDone"), 15_000, 500);
    expect(await app.titles("once")).toEqual(["only one"]);
  });
});
