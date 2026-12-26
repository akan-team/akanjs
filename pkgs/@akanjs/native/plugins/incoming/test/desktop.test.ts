import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type DesktopContext, linkClaimed } from "../../../packages/desktop/src/plugin.ts";
import { DesktopAccountOwner, hearsAccount } from "../../account/src/desktopAccount.ts";
import { createDesktopDocuments } from "../../documents/src/desktop.ts";
import { keepsDocuments } from "../../documents/src/desktopKeeper.ts";
import { createDesktopIncoming } from "../src/desktop.ts";
import type { IncomingList } from "../src/index.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-incoming-"));
afterAll(() => {
  hearsAccount("incoming", () => undefined);
  rmSync(root, { recursive: true, force: true });
});

const board = { name: "Board", mime: "application/vnd.acme.board", extensions: ["board"], own: true };
const file = (name: string, text = name) => {
  const path = join(root, name);
  writeFileSync(path, text);
  return path;
};

const signIn = (person: string) => new DesktopAccountOwner(join(root, "account.json")).set(person, false);

type Lookup = NonNullable<Parameters<typeof createDesktopIncoming>[0]>;

/** One run of the app over a data folder. */
const start = async (
  data: string,
  { dev = false, fileTypes = [board], ...lookup }: Lookup & { dev?: boolean; fileTypes?: (typeof board)[] } = {},
) => {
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
  const plugin = createDesktopIncoming(lookup);
  await plugin.setup?.(ctx);
  const call = async <T>(method: "list" | "done" | "takeArrived", args = {}) =>
    (await plugin.methods[method]?.(args as never, ctx as never)) as T;
  const send = (...paths: string[]) => opened?.({ urls: paths.map((path) => pathToFileURL(path).href) });
  const receiving = async () => (await call<IncomingList>("list")).receiving;
  return {
    events,
    served,
    send,
    receiving,
    open: async (...paths: string[]) => {
      send(...paths);
      while (await receiving()) await Bun.sleep(1);
    },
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
    first.send(plan, file("notes.txt"));
    expect(await first.receiving()).toBe(1);
    while (await first.receiving()) await Bun.sleep(1);
    expect(first.events).toEqual(["changed", "changed"]);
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

  test("come with the document they are saved by, for who opened them and until they sign out", async () => {
    const data = mkdtempSync(join(root, "data-"));
    const { open, list } = await start(data);
    const ctx = { app: { id: "com.example" }, appLocalDataDir: data } as unknown as DesktopContext;
    const documents = createDesktopDocuments();
    await documents.setup?.(ctx);
    signIn("ann");
    const plan = file("saved.board", "a plan");
    await open(plan);
    const opened = async () => (await list())[0]?.files[0]?.document;
    const document = await opened();
    expect(document).toMatchObject({ name: "saved.board", writable: true, lasting: true });
    await documents.methods.save?.({ id: document?.id ?? "", version: document?.version, data: btoa("my plan") }, ctx);
    expect(readFileSync(plan, "utf8")).toBe("my plan");
    expect((await opened())?.version).not.toBe(document?.version);
    new DesktopAccountOwner(join(root, "account.json")).set(null, true);
    signIn("ann");
    expect((await list())[0]?.files[0]?.name).toBe("saved.board");
    expect(await opened()).toBeUndefined();
    keepsDocuments(null);
    hearsAccount("documents", () => undefined);
  });

  test("one that was deleted since is named as unreadable", async () => {
    const { open, list } = await start(mkdtempSync(join(root, "data-")));
    const gone = file("gone.board");
    await open(gone);
    rmSync(gone);
    expect(await list()).toMatchObject([{ files: [], skipped: [{ name: "gone.board", reason: "unreadable" }] }]);
  });

  test("belong to who is signed in, and one nobody was signed in for to who signs in next", async () => {
    const { open, list, call } = await start(mkdtempSync(join(root, "data-")));
    await open(file("one.board"));
    expect(await call<{ count: number }>("takeArrived")).toEqual({ count: 1 });
    expect(await call<{ count: number }>("takeArrived")).toEqual({ count: 0 });
    signIn("ann");
    expect(await call<{ count: number }>("takeArrived")).toEqual({ count: 1 });
    signIn("bob");
    expect(await list()).toEqual([]);
    await open(file("two.board"));
    expect((await list()).map(({ files }) => files[0]?.name)).toEqual(["two.board"]);
    signIn("ann");
    expect((await list()).map(({ files }) => files[0]?.name)).toEqual(["one.board"]);
  });

  test("one still being looked up is for who opened it, not for who signs in meanwhile", async () => {
    const slow = Promise.withResolvers<{ path: string; size: number; changedAt: number }>();
    const { send, list, receiving } = await start(mkdtempSync(join(root, "data-")), { find: () => slow.promise });
    signIn("ann");
    send(file("slow.board"));
    signIn("bob");
    slow.resolve({ path: join(root, "slow.board"), size: 1, changedAt: 1 });
    while (await receiving()) await Bun.sleep(1);
    expect(await list()).toEqual([]);
    signIn("ann");
    expect(await list()).toHaveLength(1);
  });

  test("one changed since has another address, which a page's picture asks for again", async () => {
    const { open, list, call } = await start(mkdtempSync(join(root, "data-")));
    const plan = file("changed.board", "before");
    await open(plan);
    const [first] = await list();
    await call("done", { id: first?.id });
    file("changed.board", "after it");
    await open(plan);
    const [second] = await list();
    expect(second?.files[0]?.size).toBe(8);
    expect(second?.files[0]?.url).not.toBe(first?.files[0]?.url);
  });

  test.skipIf(process.platform === "win32")("a link is the file it leads to", async () => {
    const { open, list, served } = await start(mkdtempSync(join(root, "data-")));
    const link = (name: string, target: string) => {
      symlinkSync(target, join(root, name));
      return join(root, name);
    };
    const real = file("real.board", "a plan");
    await open(link("plan-link.board", file("id_key", "secret")), link("latest", real));
    expect(await list()).toMatchObject([
      { files: [{ name: "real.board", size: 6 }], skipped: [{ name: "id_key", reason: "type" }] },
    ]);
    expect([...served.values()].map((path) => readFileSync(path, "utf8"))).toEqual(["a plan"]);
    rmSync(real);
    link("real.board", join(root, "id_key"));
    expect((await list())[0]?.files).toEqual([]);
  });

  test("one on a disk that has to wake is still taken in", async () => {
    let wakes: Promise<unknown> | null = null;
    const find = async (path: string) => {
      await (wakes ??= Bun.sleep(30));
      return { path, size: 1, changedAt: 1 };
    };
    const { open, list } = await start(mkdtempSync(join(root, "data-")), { find, withinMs: 10 });
    await open(file("asleep.board"));
    expect(await list()).toMatchObject([{ files: [{ name: "asleep.board" }], skipped: [] }]);
  });

  test("one on a drive that is gone is unreadable for now, and holds nothing else up", async () => {
    const near = file("near.board", "near");
    const far = file("far.board", "far");
    let answers = true;
    let asked = 0;
    const find = async (path: string) => {
      if (path === far) asked++;
      return path === far && !answers ? new Promise<null>(() => {}) : { path, size: 1, changedAt: 1 };
    };
    const { open, list, send } = await start(mkdtempSync(join(root, "data-")), { find, withinMs: 40 });
    await open(far);
    answers = false;
    asked = 0;
    send(near);
    const lists = await Promise.all([list(), list(), Bun.sleep(5).then(list)]);
    expect(asked).toBe(1);
    expect(lists[2]).toMatchObject([
      { files: [], skipped: [{ name: "far.board", reason: "unreadable" }] },
      { files: [{ name: "near.board" }] },
    ]);
  });

  test.skipIf(process.platform === "win32")("are kept in a file of the same mode as the account's", async () => {
    const data = mkdtempSync(join(root, "data-"));
    const app = await start(data);
    await app.open(file("mode.board"));
    expect(statSync(join(data, "akan-native-inbox.json")).mode & 0o777).toBe(0o600);
  });
});
