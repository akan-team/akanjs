import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { WsClient } from "../../../pkgs/akanjs/fetch/client/wsClient";
import { until } from "../../../pkgs/akanjs/test/until";
import { OutageApp } from "./OutageApp";
import { areOutagesTried, Opened, outageTimeoutMs } from "./OutageCases";
import { Traffic } from "./Traffic";

setDefaultTimeout(outageTimeoutMs);

describe.if(areOutagesTried)("a process of the app is killed", () => {
  const opened = new Opened();
  let app: OutageApp;

  beforeAll(async () => {
    app = await opened.add(OutageApp.start({ mode: "single", replicas: 2, queueLeaseMs: 3_000 }));
  });
  afterAll(async () => await opened.close());

  const queue = async (title: string, attempts: number) =>
    await app.ask("/api/outageNote/queueNote", { body: { title, workMs: 2_000, attempts } });
  const ranBy = async (line: string) =>
    await until(async () => (await app.runs()).find(({ what }) => what === line), 30_000);
  const isAlive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  /** A browser tab that shows the shelf `live`. */
  const openTab = () => {
    const tab = { titles: new Set<string>(), client: new WsClient(`${app.origin.replace("http", "ws")}/api/ws`) };
    const read = async () => {
      for (const title of await app.titles("live")) tab.titles.add(title);
    };
    tab.client.configure({ reconnect: { min: 200, max: 1_000 } }).connect();
    tab.client.subscribe({
      key: "outageNoteLiveOnShelf",
      data: ["live"],
      handleEvent: (event) => {
        const { op, light } = event as { op: string; light?: { title: string } };
        if (op === "enter" && light) tab.titles.add(light.title);
      },
      handleResync: () => void read(),
    });
    return tab;
  };

  test("a replica: its job runs again elsewhere, open tabs catch up, and callers of the other notice nothing", async () => {
    const tabs = Array.from({ length: 4 }, openTab);
    const shows = (title: string) => tabs.every(({ titles }) => titles.has(title));
    await until(
      async () => {
        await app.addNote("joined", "live");
        return shows("joined");
      },
      10_000,
      500,
    );
    await queue("twice", 2);
    const { pid } = await ranBy("run twice 1");
    const traffic = new Traffic(app, ["ping", "read", "write", "ready", "health"]);
    await Bun.sleep(500);
    process.kill(pid, "SIGKILL");
    const killed = performance.now();
    const added: string[] = [];
    for (let n = 0; n < 10; n++)
      if ((await app.addNote(`meanwhile ${n}`, "live")).status === 200) added.push(`meanwhile ${n}`);
    expect(added.length).toBeGreaterThan(5);
    await until(async () => {
      const replicas = await app.replicas();
      return replicas.length === 2 && replicas.every((replica) => replica.pid !== pid);
    }, 20_000);
    await until(() => added.every(shows), 20_000);
    await traffic.stop();
    for (const call of ["ready", "health"] as const) expect(traffic.answers(call)).toEqual(["200"]);
    for (const call of ["ping", "read", "write"] as const)
      expect(traffic.servedAfterMs(call, killed)).toBeLessThan(2_000);

    await ranBy("done twice");
    const runs = (await app.runs())
      .map(({ what }) => what)
      .filter((what) => what.endsWith(" twice") || /twice \d/.test(what));
    expect(runs).toEqual(["run twice 1", "run twice 2", "done twice"]);

    await queue("once", 1);
    const last = await ranBy("run once 1");
    process.kill(last.pid, "SIGKILL");
    await until(async () => (await app.runs()).some(({ what }) => /^failed .+lease ran out/.test(what)), 30_000);
    expect((await app.runs()).filter(({ what }) => /^(run|done) once/.test(what))).toHaveLength(1);
    for (const { client } of tabs) client.destroy();
  });

  test("the gateway: its replicas end with it, and tabs catch up with the app that is started next", async () => {
    await app.untilReady();
    const tab = openTab();
    const replicas = await until(async () => {
      const all = await app.replicas();
      return all.length === 2 && all;
    }, 20_000);
    await app.kill();
    await app.exited;
    await until(() => !replicas.some(({ pid }) => isAlive(pid)), 10_000);
    app.boot();
    await app.untilReady();
    await app.addNote("after the restart", "live");
    await until(() => tab.titles.has("after the restart"), 15_000);
    tab.client.destroy();
  });
});
