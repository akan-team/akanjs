import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  desktopBackgroundFor,
  type DesktopBackgroundOutcome,
  type DesktopBackgroundWork,
} from "../../../packages/desktop/src/background.ts";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { DesktopAccountOwner } from "../../account/src/desktopAccount.ts";
import { createDesktopBackground } from "../src/desktop.ts";
import type { BackgroundTask } from "../src/index.ts";

let appDir = "";

beforeAll(() => {
  appDir = mkdtempSync(join(tmpdir(), "akan-background-"));
  mkdirSync(join(appDir, "_akan"));
  writeFileSync(
    join(appDir, "_akan", "background.json"),
    '{"handlers":["transfer","schedule"],"schedule":{"news":{"every":60}}}',
  );
});
afterAll(() => rmSync(appDir, { recursive: true, force: true }));

const start = ({ dev = false, dir = appDir } = {}) => {
  const windows: { op: string; args: Record<string, unknown> }[] = [];
  let id = 1;
  const base = {
    dev,
    onQuit: () => () => {},
    shell: async (op: string, args: Record<string, unknown>) => {
      windows.push({ op, args });
      return op === "window.create" ? { id: ++id } : undefined;
    },
  } as unknown as DesktopContext;
  const plugin = createDesktopBackground(dir);
  void plugin.setup?.(base);
  const from = (window: number) => Object.assign(Object.create(base) as DesktopContext, { window });
  type Methods = Record<string, (args: unknown, ctx: DesktopContext) => Promise<unknown>>;
  const call = async (window: number, method: string, args?: unknown) =>
    await (plugin.methods as Methods)[method]?.(args, from(window));
  const task = async (window: number) => ((await call(window, "task")) as { task?: BackgroundTask }).task;
  const opened = () => windows.filter(({ op }) => op === "window.create").length;
  const closed = async () => {
    for (let turn = 0; turn < 200 && !windows.some(({ op }) => op === "window.destroy"); turn++) await Bun.sleep(1);
    return windows.filter(({ op }) => op === "window.destroy").map(({ args }) => args.window);
  };
  return { plugin, windows, call, task, opened, closed };
};

const run = (work: Partial<DesktopBackgroundWork> = {}): Promise<DesktopBackgroundOutcome> =>
  desktopBackgroundFor("transfer")?.run({ kind: "transfer", data: { n: 1 }, ...work }) ??
  Promise.reject(new Error("no page"));

const codeOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: { code?: string }) => error.code,
  );

describe("the background page of a desktop app", () => {
  test("is one window nobody sees, for one piece of work after the other, and gone after the last", async () => {
    const app = start();
    const first = run();
    const second = run({ data: { n: 2 } });
    expect(app.windows).toEqual([
      {
        op: "window.create",
        args: { path: "/_akan/background.html", visible: false, auxiliary: true, skipTaskbar: true },
      },
    ]);
    const one = await app.task(2);
    expect(one).toMatchObject({ kind: "transfer", data: { n: 1 } });
    expect(one?.limit).toBeGreaterThan(20_000);
    await app.call(2, "done", { id: one?.id, outcome: "new" });
    expect(await first).toBe("new");
    const two = await app.task(2);
    expect(two?.data).toEqual({ n: 2 });
    await app.call(2, "done", { id: two?.id, outcome: "none" });
    expect(await second).toBe("none");
    expect(await app.task(2)).toBeUndefined();
    expect(await app.closed()).toEqual([2]);
    expect(app.opened()).toBe(1);
  });

  test("a page that takes too long or ends has failed, and what waits gets a new one", async () => {
    const app = start();
    const slow = run({ limitMs: 5 });
    const next = run();
    expect(await slow).toBe("failed");
    expect(app.opened()).toBe(2);
    const task = await app.task(3);
    expect(task).toBeDefined();
    app.plugin.onDocumentEnd?.({ window: 3, id: "d" }, {} as DesktopContext);
    expect(await next).toBe("failed");
  });

  test("a page that asks again in the middle of its work has started over: the work failed, and the next gets a new one", async () => {
    const app = start();
    const work = run();
    const next = run();
    expect(await app.task(2)).toBeDefined();
    expect(await app.task(2)).toBeUndefined();
    expect(await work).toBe("failed");
    expect(app.opened()).toBe(2);
    const task = await app.task(3);
    await app.call(3, "done", { id: task?.id, outcome: "new" });
    expect(await next).toBe("new");
  });

  test("goes with the person it is signed in as, and with it what it had of theirs", async () => {
    const owner = new DesktopAccountOwner(join(appDir, "account.json"));
    owner.set("ann", false);
    const app = start();
    const running = run();
    const waiting = run();
    const turn = run({ kind: "schedule" });
    expect(await app.task(2)).toBeDefined();
    owner.set("ben", false);
    expect(await Promise.all([running, waiting, turn])).toEqual(["none", "none", "failed"]);
    expect(await app.closed()).toEqual([2]);
    void run();
    expect(app.opened()).toBe(2);
  });

  test("is refused what needs a window, by the host and at once, and any other page is not", async () => {
    const app = start();
    const asked: number[] = [];
    const vault = defineDesktopPlugin<{ open(): Promise<string>; keep(): Promise<string> }>({
      id: "vault",
      methods: {
        open: (_, { window }) => {
          asked.push(window ?? 0);
          return "opened";
        },
        keep: () => "kept",
      },
    });
    const host = createDispatcher(
      [vault],
      {
        app: { id: "dev.test", name: "Test", version: "1.0.0" },
        appDataDir: appDir,
        emit: () => {},
        registerFile: (_, mime) => ({ url: "/__akan_native/file/x", mime, size: 0 }),
      },
      { windowed: { vault: ["open"] } },
    );
    const from = (window: number, method: string) =>
      host.handle(JSON.stringify({ v: 1, id: window * 10 + method.length, plugin: "vault", method }), window);
    const refused = { ok: false, error: { code: "UNSUPPORTED" } };
    const work = run();
    expect(await from(2, "open")).toMatchObject(refused);
    expect(await from(2, "keep")).toMatchObject({ ok: true, result: "kept" });
    expect(await from(1, "open")).toMatchObject({ ok: true, result: "opened" });
    const task = await app.task(2);
    await app.call(2, "done", { id: task?.id, outcome: "new" });
    expect(await work).toBe("new");
    expect(await app.task(2)).toBeUndefined();
    expect(await from(2, "open")).toMatchObject(refused); // on its way out
    expect(asked).toEqual([1]);
  });

  test("gives work to no other page", async () => {
    const app = start();
    const work = run({ limitMs: 50 });
    expect(await codeOf(app.call(1, "task"))).toBe("UNSUPPORTED");
    expect(await codeOf(app.call(1, "done", { id: "x", outcome: "new" }))).toBe("UNSUPPORTED");
    expect(await work).toBe("failed");
  });

  test("answers only to the handlers the web bundle has, and run() only in a debug build", async () => {
    start();
    expect(desktopBackgroundFor("push")).toBeNull();
    expect(desktopBackgroundFor("schedule")?.schedule).toEqual({ news: { every: 60 } });
    start({ dir: join(appDir, "nothing") });
    expect(desktopBackgroundFor("transfer")).toBeNull();
    expect(await codeOf(start().call(1, "run", { kind: "transfer" }))).toBe("UNSUPPORTED");
    expect(await codeOf(start({ dev: true }).call(1, "run", { kind: "push" }))).toBe("NOT_FOUND");
    const app = start({ dev: true });
    const ran = app.call(1, "run", { kind: "transfer", data: { n: 3 } });
    const task = await app.task(2);
    await app.call(2, "done", { id: task?.id, outcome: "new" });
    expect(await ran).toMatchObject({ outcome: "new" });
  });

  test("run() refuses a schedule nobody wrote, by its name and with those there are", async () => {
    const app = start({ dev: true });
    await expect(app.call(1, "run", { kind: "schedule", name: "nwes" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/no schedule named "nwes".*which has: news$/),
    });
    expect(app.opened()).toBe(0);
    const ran = app.call(1, "run", { kind: "schedule", name: "news" });
    const task = await app.task(2);
    expect(task).toMatchObject({ kind: "schedule", name: "news" });
    await app.call(2, "done", { id: task?.id, outcome: "none" });
    expect(await ran).toMatchObject({ outcome: "none" });
  });
});
