import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openedType } from "../../../packages/core/src/fileTypes.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { account } from "../../account/src/index.ts";
import { incoming, INCOMING_STORAGE_KEY, splitSharedText } from "../src/index.ts";
import { takesType } from "../src/sharedText.ts";
import vectors from "./vectors/shared-text.json";

let host: MockHost | null = null;
const stored = new Map<string, string>();
const listeners = new Set<(event: { key: string | null }) => void>();
const original = { window: globalThis.window, localStorage: globalThis.localStorage };

const install = (platform: "web" | "ios" | "macos", plugins = {}) => {
  host = installMockHost({ platform, plugins });
  const localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  Object.assign(globalThis, {
    window: {
      localStorage,
      addEventListener: (_: string, listener: (event: { key: string | null }) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: { key: string | null }) => void) => listeners.delete(listener),
    },
  });
};

const store = (shares: unknown) => void stored.set(INCOMING_STORAGE_KEY, JSON.stringify(shares));
const kept = () => JSON.parse(stored.get(INCOMING_STORAGE_KEY) ?? "[]") as { id: string; account?: string }[];
const ids = async () => (await incoming.list()).items.map(({ id }) => id);

beforeEach(() => stored.clear());

afterEach(async () => {
  await account.set({ account: null }).catch(() => undefined);
  host?.uninstall();
  host = null;
  Object.assign(globalThis, original);
});

describe("a shared text", () => {
  for (const { in: shared, text, url } of vectors.texts)
    test(JSON.stringify(shared), () => {
      expect(splitSharedText(shared)).toEqual({ ...(text ? { text } : {}), ...(url ? { url } : {}) });
    });

  for (const { accepts, mime, taken } of vectors.types)
    test(`${mime} for ${accepts.join(", ") || "nothing"}`, () => {
      expect(takesType(accepts, mime)).toBe(taken);
    });
});

describe("the type of an opened file", () => {
  const kinds = [
    { mime: "application/vnd.example.board", extensions: ["board"] },
    { mime: "image/*", extensions: ["png", "jpg"] },
  ];
  for (const { name, reported, type } of vectors.opened)
    test(`${name} as ${reported || "nothing"}`, () => {
      expect(openedType(kinds, name, reported)).toBe(type);
    });
});

describe("the inbox of a browser", () => {
  beforeEach(() => install("web"));

  test("lists what was shared, oldest first, with a link told apart from its words", async () => {
    store([
      { id: "b", at: Date.now(), text: "A good read https://example.com/a", title: " News " },
      { id: "a", at: Date.now() - 1000, text: "words https://example.com/in-text", url: "https://example.com/own" },
    ]);
    const { items, receiving } = await incoming.list();
    expect(receiving).toBe(0);
    expect(items).toEqual([
      {
        id: "a",
        kind: "share",
        at: expect.any(Number),
        text: "words https://example.com/in-text",
        url: "https://example.com/own",
        files: [],
        skipped: [],
      },
      {
        id: "b",
        kind: "share",
        at: expect.any(Number),
        title: "News",
        text: "A good read",
        url: "https://example.com/a",
        files: [],
        skipped: [],
      },
    ]);
  });

  test("an address that is none of the web is words, as on a phone", async () => {
    store([
      { id: "a", at: 1 + Date.now(), text: "Call me", url: "tel:+123" },
      { id: "b", at: 2 + Date.now(), url: "notes:open/1" },
    ]);
    const { items } = await incoming.list();
    expect(items.map(({ text, url }) => ({ text, url }))).toEqual([
      { text: "Call me\ntel:+123", url: undefined },
      { text: "notes:open/1", url: undefined },
    ]);
  });

  test("leaves out what is older than seven days and what is not an item", async () => {
    store([
      { id: "old", at: Date.now() - 8 * 86_400_000, text: "x" },
      null,
      "x",
      { id: 1 },
      { id: "new", at: Date.now() },
    ]);
    expect(await ids()).toEqual(["new"]);
    stored.set(INCOMING_STORAGE_KEY, "{");
    expect(await ids()).toEqual([]);
  });

  test("an item is of who was signed in when it was claimed, and one nobody claimed of who signs in next", async () => {
    store([{ id: "one", at: Date.now(), text: "x" }]);
    expect(await ids()).toEqual(["one"]);
    await account.set({ account: "ann" });
    expect(await ids()).toEqual(["one"]);
    await account.set({ account: "bob" });
    expect(await ids()).toEqual([]);
    store([...kept(), { id: "two", at: Date.now(), text: "y" }]);
    await account.set({ account: null });
    expect(await ids()).toEqual(["two"]);
    await account.set({ account: "ann" });
    expect(await ids()).toEqual(["one", "two"]);
  });

  test("done removes the item, tells who listens, and is quiet about one done before", async () => {
    store([{ id: "one", at: Date.now(), text: "x" }]);
    let changes = 0;
    const stop = incoming.listen("changed", () => changes++);
    await incoming.done({ id: "one" });
    await incoming.done({ id: "one" });
    expect(await ids()).toEqual([]);
    expect(changes).toBe(1);
    for (const listener of listeners) listener({ key: INCOMING_STORAGE_KEY });
    for (const listener of listeners) listener({ key: "another" });
    expect(changes).toBe(2);
    stop();
    await expect(incoming.done({ id: "" })).rejects.toMatchObject({ code: "INVALID_ARGS" });
  });

  test("another window of the app hears of it, and this one hears the others", async () => {
    store([{ id: "one", at: Date.now(), text: "x" }]);
    const other = new BroadcastChannel("akan-incoming");
    const told = Promise.withResolvers<void>();
    other.onmessage = () => told.resolve();
    let changes = 0;
    const heard = Promise.withResolvers<void>();
    const stop = incoming.listen("changed", () => (++changes === 2 ? heard.resolve() : undefined));
    await incoming.done({ id: "one" });
    await told.promise;
    expect(changes).toBe(1);
    other.postMessage(null);
    await heard.promise;
    stop();
    other.close();
  });

  test("a browser opens the shared page itself, so none is left to open", async () => {
    store([{ id: "one", at: Date.now(), text: "x" }]);
    expect(await incoming.takeArrived()).toEqual({ count: 0 });
  });
});

test("an app whose host has no inbox says so", async () => {
  install("ios");
  expect(incoming.isSupported("list")).toBe(false);
  await expect(incoming.list()).rejects.toMatchObject({ code: "UNSUPPORTED" });
});
