import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import type { ListedShortcut } from "../../../packages/core/src/shortcuts.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import type { NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import { shortcutArgument } from "../../../packages/desktop/src/shortcuts.ts";
import { createDesktopAccount } from "../../account/src/desktop.ts";
import { createDesktopShortcuts } from "../src/desktop.ts";
import { type Shortcut, shortcuts } from "../src/index.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-shortcuts-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const listed: ListedShortcut[] = [
  { id: "compose", title: "New note", titles: { ko: "새 메모" }, url: "/note/new" },
  { id: "inbox", title: "Inbox", url: "/inbox" },
];
const chat: Shortcut = { id: "chat 42", title: "Ann", url: "/chat/42" };

/** One run of a desktop app over a data folder. */
const start = async (
  data: string,
  { platform = "win32", packagedAs }: { platform?: NodeJS.Platform; packagedAs?: "msix" } = {},
) => {
  const listeners = new Map<string, ((event: NativeEvent) => void)[]>();
  const opened: (string | null)[] = [];
  const shown: { id: string; label: string }[][] = [];
  const dispatcher = createDispatcher([createDesktopAccount(), createDesktopShortcuts(platform)], {
    app: { id: "dev.test", name: "Test", version: "1.0.0", build: 1, ...(packagedAs ? { packagedAs } : {}) },
    appDataDir: data,
    emit: () => undefined,
    registerFile: () => ({ url: "", mime: "", size: 0 }),
    shortcuts: listed,
    openPage: (path) => void opened.push(path),
    onNativeEvent: (type, listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      return () =>
        void listeners.set(
          type,
          (listeners.get(type) ?? []).filter((one) => one !== listener),
        );
    },
    shell: async (op, args) => {
      if (op === "device.language") return { tag: "ko-KR" };
      if (op === "shortcuts.set") shown.push(args?.items as { id: string; label: string }[]);
      return null;
    },
  });
  await dispatcher.launched;
  const tell = (event: NativeEvent) => {
    for (const listener of listeners.get(event.type) ?? []) listener(event);
  };
  const call = async (plugin: string, method: string, args?: unknown) =>
    (await dispatcher.handle(JSON.stringify({ v: 1, id: 1, plugin, method, args }))) as {
      error?: { code: string; message: string };
    };
  return {
    opened,
    shown,
    call,
    set: (entries: unknown) => call("shortcuts", "set", { shortcuts: entries }),
    choose: (id: string) => tell({ type: "shortcut", shortcut: id }),
    pageLoad: () => tell({ type: "pageLoad", event: "finished" }),
  };
};
const until = async (holds: () => boolean, ms = 10_000) => {
  for (const deadline = Date.now() + ms; !holds(); await Bun.sleep(5))
    if (Date.now() > deadline) throw new Error("timed out");
};
const folder = () => mkdtempSync(join(root, "data-"));
/** From here on the list cannot be written: a folder has the name of the file it goes through. */
const fillDisk = (data: string) => mkdirSync(join(data, "akan-native-shortcuts.json.next"));

describe("the page's shortcuts", () => {
  test("a browser says it has none, and a phone gets the whole list", async () => {
    host = installMockHost({ platform: "web" });
    expect(shortcuts.isSupported("set")).toBe(false);
    expect(isAkanNativeError(await shortcuts.set({ shortcuts: [chat] }).catch((e) => e), "UNSUPPORTED")).toBe(true);
    host.uninstall();
    const set: unknown[] = [];
    host = installMockHost({
      platform: "ios",
      plugins: { shortcuts: { methods: { set: (args: unknown) => void set.push(args) }, events: [] } },
    });
    await shortcuts.set({ shortcuts: [chat] });
    expect(set).toEqual([{ shortcuts: [chat] }]);
  });

  test("come after the app's own, in the person's language, and are there at the next start", async () => {
    const data = folder();
    const app = await start(data);
    app.pageLoad();
    await until(() => app.shown.length > 0);
    const own = [
      { id: "app:compose", label: "새 메모" },
      { id: "app:inbox", label: "Inbox" },
    ];
    expect(app.shown).toEqual([own]);
    expect(await app.set([chat])).not.toHaveProperty("error");
    expect(app.shown.at(-1)).toEqual([...own, { id: "page:chat%2042", label: "Ann" }]);
    const file = join(data, "akan-native-shortcuts.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ v: 1, shortcuts: [chat] });
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);

    const next = await start(data);
    next.choose("page:chat%2042");
    expect(next.opened).toEqual(["/chat/42"]);
    await next.set([]);
    expect(next.shown.at(-1)).toEqual(own);

    writeFileSync(file, JSON.stringify({ v: 1, shortcuts: [{ ...chat, url: "https://evil.example" }] }));
    const changed = await start(data);
    changed.choose("page:chat%2042");
    expect(changed.opened).toEqual([null]);
  });

  test("a wrong entry is refused and the list stays as it was", async () => {
    const app = await start(folder());
    await app.set([chat]);
    const shown = app.shown.length;
    for (const wrong of [
      "chat",
      [{ ...chat, id: "" }],
      [chat, chat],
      [{ ...chat, title: " " }],
      [{ ...chat, url: "https://evil.example" }],
      [{ ...chat, url: "//evil.example" }],
    ])
      expect((await app.set(wrong)).error?.code).toBe("INVALID_ARGS");
    expect(app.shown).toHaveLength(shown);
    app.choose("page:chat%2042");
    expect(app.opened).toEqual(["/chat/42"]);
  });

  test("Linux and an app from the Store have a fixed list, whose entries still open", async () => {
    for (const app of [
      await start(folder(), { platform: "linux" }),
      await start(folder(), { platform: "win32", packagedAs: "msix" }),
    ]) {
      app.pageLoad();
      expect((await app.set([chat])).error?.code).toBe("UNSUPPORTED");
      expect(app.shown).toEqual([]);
      app.choose("app:compose");
      expect(app.opened).toEqual(["/note/new"]);
    }
  });
});

describe("a chosen shortcut", () => {
  test("opens a page the app listed; any other name, and an address, only brings the window forward", async () => {
    const app = await start(folder());
    await app.set([chat]);
    app.choose("app:inbox");
    for (const name of ["app:gone", "page:chat 42", "page:compose", "/admin", "https://evil.example", ""])
      app.choose(name);
    expect(app.opened).toEqual(["/inbox", null, null, null, null, null, null]);
  });

  test("is gone with the account it was for, also for the next person and at the next start", async () => {
    const data = folder();
    const app = await start(data);
    await app.call("account", "set", { account: "ann" });
    await app.set([chat]);
    await app.call("account", "set", { account: "ann" });
    app.choose("page:chat%2042");
    expect(app.opened).toEqual(["/chat/42"]);

    await app.call("account", "set", { account: null, signedOut: true });
    await until(() => app.shown.at(-1)?.length === 2);
    expect(app.shown.at(-1)?.map(({ id }) => id)).toEqual(["app:compose", "app:inbox"]);
    app.choose("page:chat%2042");
    expect(app.opened.at(-1)).toBeNull();
    const next = await start(data);
    next.choose("page:chat%2042");
    expect(next.opened).toEqual([null]);

    await next.call("account", "set", { account: "ann" });
    await next.set([chat]);
    await next.call("account", "set", { account: "bo" });
    next.choose("page:chat%2042");
    expect(next.opened.at(-1)).toBeNull();
  });

  test("is gone with the account on a full disk too", async () => {
    const data = folder();
    const app = await start(data);
    await app.call("account", "set", { account: "ann" });
    await app.set([chat]);
    fillDisk(data);
    await app.call("account", "set", { account: null, signedOut: true });
    await until(() => app.shown.at(-1)?.length === 2);
    const next = await start(data);
    next.pageLoad();
    await until(() => next.shown.length > 0);
    expect(next.shown.at(-1)?.map(({ id }) => id)).toEqual(["app:compose", "app:inbox"]);
  });

  test("still opens its page after a list that could not be kept", async () => {
    const data = folder();
    const app = await start(data);
    await app.set([chat]);
    const shown = app.shown.length;
    fillDisk(data);
    expect(await app.set([{ id: "chat 7", title: "Bo", url: "/chat/7" }])).toHaveProperty("error");
    expect(app.shown).toHaveLength(shown);
    app.choose("page:chat%2042");
    expect(app.opened).toEqual(["/chat/42"]);
  });

  test("arrives as one argument of a start, beside nothing else", () => {
    expect(shortcutArgument(["--akan-shortcut=page:chat%2042"])).toBe("page:chat%2042");
    expect(shortcutArgument(["--akan-shortcut=app:inbox", "--flag"])).toBeNull();
    expect(shortcutArgument(["notes://open"])).toBeNull();
    expect(shortcutArgument([])).toBeNull();
  });
});
