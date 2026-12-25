import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type DesktopContext, linkClaimed } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopIncoming } from "../src/desktop.ts";
import type { IncomingList } from "../src/index.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-incoming-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const board = { name: "Board", mime: "application/vnd.acme.board", extensions: ["board"], own: true };
const file = (name: string, text = name) => {
  const path = join(root, name);
  writeFileSync(path, text);
  return path;
};

/** One run of the app over a data folder. */
const start = async (data: string, { dev = false, fileTypes = [board] } = {}) => {
  let opened: ((event: { urls: string[] }) => void) | undefined;
  const events: string[] = [];
  const served = new Map<string, string>();
  const ctx = {
    appLocalDataDir: data,
    dev,
    fileTypes,
    onNativeEvent: (_: string, listener: typeof opened) => {
      opened = listener;
      return () => undefined;
    },
    emit: (event: string) => void events.push(event),
    registerFile: (path: string, mime: string) => {
      const url = `/__akan_native/file/${served.size + 1}`;
      served.set(url, path);
      return { url, mime, size: 0 };
    },
    servesFile: (url: string) => served.has(url),
  } as unknown as DesktopContext;
  const plugin = createDesktopIncoming();
  await plugin.setup?.(ctx);
  const call = async <T>(method: "list" | "done" | "setAccount" | "takeArrived", args = {}) =>
    (await plugin.methods[method]?.(args as never, ctx as never)) as T;
  return {
    events,
    served,
    open: (...paths: string[]) => opened?.({ urls: paths.map((path) => pathToFileURL(path).href) }),
    list: async () => (await call<IncomingList>("list")).items,
    call,
  };
};

describe("files a desktop app is opened with", () => {
  test("are no links to the app, except in one that names no documents", async () => {
    const url = pathToFileURL(file("three.board")).href;
    await start(mkdtempSync(join(root, "data-")), { fileTypes: [] });
    expect(linkClaimed(url)).toBe(false);
    await start(mkdtempSync(join(root, "data-")));
    expect(linkClaimed(url)).toBe(true);
    expect(linkClaimed("sample://open")).toBe(false);
  });

  test("are listed where they lie, outlive the app, and stay on the disk when the page is done", async () => {
    const data = mkdtempSync(join(root, "data-"));
    const plan = file("plan.board", "a plan");
    const first = await start(data);
    first.open(plan, file("notes.txt"));
    expect(first.events).toEqual(["changed"]);
    const [item] = await first.list();
    expect(item).toMatchObject({
      kind: "open",
      files: [{ name: "plan.board", mime: "application/vnd.acme.board", size: 6 }],
      skipped: [{ name: "notes.txt", reason: "type" }],
    });
    expect((await first.list())[0]?.files[0]?.url).toBe(item?.files[0]?.url ?? "");
    first.served.clear();
    expect((await first.list())[0]?.files[0]?.url).toBeDefined();
    expect([...first.served.values()]).toEqual([plan]);

    const second = await start(data);
    expect((await second.list()).map(({ id }) => id)).toEqual([item?.id ?? ""]);
    expect(await start(data, { dev: true }).then((debug) => debug.list())).toEqual([]);
    await second.call("done", { id: item?.id });
    expect(await second.list()).toEqual([]);
    expect(second.events).toEqual(["changed"]);
    expect(readFileSync(plan, "utf8")).toBe("a plan");
    await second.call("done", { id: "gone" });
    expect(second.events).toHaveLength(1);
  });

  test("one that was deleted since is named as unreadable", async () => {
    const { open, list } = await start(mkdtempSync(join(root, "data-")));
    const gone = file("gone.board");
    open(gone);
    rmSync(gone);
    expect(await list()).toMatchObject([{ files: [], skipped: [{ name: "gone.board", reason: "unreadable" }] }]);
  });

  test("belong to who is signed in, and one nobody was signed in for to who signs in next", async () => {
    const { open, list, call } = await start(mkdtempSync(join(root, "data-")));
    open(file("one.board"));
    expect(await call<{ count: number }>("takeArrived")).toEqual({ count: 1 });
    expect(await call<{ count: number }>("takeArrived")).toEqual({ count: 0 });
    await call("setAccount", { account: "ann" });
    expect(await call<{ count: number }>("takeArrived")).toEqual({ count: 1 });
    await call("setAccount", { account: "bob" });
    expect(await list()).toEqual([]);
    open(file("two.board"));
    expect((await list()).map(({ files }) => files[0]?.name)).toEqual(["two.board"]);
    await call("setAccount", { account: "ann" });
    expect((await list()).map(({ files }) => files[0]?.name)).toEqual(["one.board"]);
  });
});
