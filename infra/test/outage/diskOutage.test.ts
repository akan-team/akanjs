import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "../../../pkgs/akanjs/test/until";
import { OutageApp } from "./OutageApp";
import { areOutagesTried, Opened, outageTimeoutMs } from "./OutageCases";
import { Traffic } from "./Traffic";

setDefaultTimeout(outageTimeoutMs);

describe.if(areOutagesTried)("the disk under SQLite takes no more", () => {
  const opened = new Opened();
  let app: OutageApp;

  beforeAll(async () => {
    app = await opened.add(OutageApp.start({ mode: "single", replicas: 2, diskMb: 24 }));
  });
  afterAll(async () => await opened.close());

  test("full while the app runs: writes are refused and told as unsaved, reads go on, and there is no restart", async () => {
    const traffic = new Traffic(app, ["ping", "read", "write", "page", "cached", "keep", "job", "ready", "health"]);
    await Bun.sleep(1_000);
    await app.disk.fill();
    const from = performance.now();
    await Bun.sleep(4_000);
    const to = performance.now();
    await app.disk.empty();
    const back = performance.now();
    await Bun.sleep(2_000);
    await traffic.stop();

    for (const call of ["write", "keep", "job"] as const) {
      expect(traffic.answers(call, { from, to })).toEqual(["503 databaseUnwritable"]);
      expect(traffic.servedAfterMs(call, back)).toBeLessThan(1_000);
    }
    for (const call of ["ping", "read", "page", "cached", "ready", "health"] as const)
      expect(traffic.answers(call)).toEqual(["200"]);
    const stored = new Set(await app.titles("written"));
    const wrong = traffic.of("write").filter(({ status, n }) => (status === 200) !== stored.has(`note${n}`));
    expect(wrong).toEqual([]);
  });

  test("full or read-only as the app starts: the log says so, and with room again it starts with all it held", async () => {
    const held = await app.titles("written");
    expect(await app.stop()).toBe(0);
    const { disk } = app;
    const cases = [
      { leave: async () => await disk.fill(), comeBack: async () => await disk.empty() },
      { leave: async () => await disk.makeReadOnly(true), comeBack: async () => await disk.makeReadOnly(false) },
    ];
    //? Which of them SQLite says depends on the file it was writing as there was no room.
    const told = /disk is full|disk I\/O error|unable to open database|readonly database|read-only/i;
    for (const { leave, comeBack } of cases) {
      const logged = await app.logFromNow();
      await leave();
      app.boot();
      await until(async () => told.test(await logged()), 20_000);
      expect((await app.ask("/_akan/app/ready")).status).not.toBe(200);
      await comeBack();
      await app.untilReady(30_000);
      expect(await app.titles("written")).toEqual(held);
      await app.stop();
    }
  });
});
