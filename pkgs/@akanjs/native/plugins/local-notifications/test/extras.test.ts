import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import { noticePicturesDir } from "../../../packages/desktop/src/notifications.ts";
import type { NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopNotifications } from "../src/desktop.ts";
import { localNotifications as ln, type NotificationExtra, type NotificationRequest } from "../src/index.ts";
import { resetWebState } from "../src/web.ts";

const EXTRAS: NotificationExtra[] = ["buttons", "group", "image", "sound"];
const PNG = `data:image/png;base64,${btoa("a png")}`;
const JPEG = `data:image/jpeg;base64,${btoa("a jpeg")}`;

let host: MockHost | null = null;
const restore: (() => void)[] = [];
afterEach(() => {
  host?.uninstall();
  host = null;
  for (const undo of restore.splice(0)) undo();
});

/** Stands in for what a web view draws with: a picture of `width` × `height`, whose PNG has `pngLength` letters. */
function drawing({ width = 40, height = 20, pngLength = PNG.length } = {}) {
  const drawn: string[] = [];
  const g = globalThis as Record<string, unknown>;
  const before = { createImageBitmap: g.createImageBitmap, document: g.document };
  g.createImageBitmap = async (file: Blob) => {
    if (file.type.startsWith("text/")) throw new Error("The source image could not be decoded.");
    return { width, height, close: () => drawn.push("closed") };
  };
  g.document = {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          fillRect: () => drawn.push("white"),
          drawImage: (_picture: unknown, _x: number, _y: number, w: number, h: number) => drawn.push(`${w}x${h}`),
        }),
        toDataURL: (type: string) => (type === "image/png" ? PNG.padEnd(pngLength, "A") : JPEG),
      };
      return canvas;
    },
  };
  restore.push(() => Object.assign(g, before));
  return drawn;
}

const onHost = (platform: "ios" | "android" | "linux" | "windows") => {
  const sent: Record<string, unknown>[] = [];
  host = installMockHost({
    platform,
    plugins: {
      "local-notifications": {
        methods: {
          schedule: ({ notifications }: { notifications: (Record<string, unknown> & { id: number })[] }) => {
            sent.push(...notifications);
            return { ids: notifications.map(({ id }) => id) };
          },
        },
        events: [],
      },
    },
  });
  return sent;
};

const answering = (answers: Record<string, Response>) => {
  const asked = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
    const answer = answers[url];
    if (!answer) throw new TypeError("Failed to fetch");
    return answer;
  }) as unknown as typeof fetch);
  restore.push(() => asked.mockRestore());
  return asked;
};

const schedule = async (...notifications: Omit<NotificationRequest, "id" | "title">[]) =>
  await ln.schedule({ notifications: notifications.map((n, i) => ({ id: i + 1, title: "T", ...n })) });

describe("a picture", () => {
  test("goes to the host as a small copy, a photo as a JPEG and what may be see-through as a PNG", async () => {
    const drawn = drawing({ width: 4_000, height: 3_000 });
    const sent = onHost("ios");
    await schedule(
      { image: new Blob(["a"], { type: "image/jpeg" }) },
      { image: new Blob(["b"], { type: "image/png" }) },
    );
    expect(sent.map(({ imageUrl }) => imageUrl)).toEqual([JPEG, PNG]);
    expect(drawn.filter((step) => step !== "closed").sort()).toEqual(["1024x768", "1024x768", "white"]);
    expect(drawn.filter((step) => step === "closed")).toHaveLength(2);
  });

  test("is no larger than it was, and a JPEG where its PNG would be heavy", async () => {
    const drawn = drawing({ pngLength: 2 * 1024 * 1024 });
    const sent = onHost("android");
    await schedule({ image: new Blob(["b"], { type: "image/webp" }) });
    expect(sent[0]).toMatchObject({ imageUrl: JPEG });
    expect(drawn).toEqual(["40x20", "white", "40x20", "closed"]);
  });

  test("is read from a file the app holds or from an address, and the file comes first", async () => {
    drawing();
    const sent = onHost("android");
    const picture = () => new Response("p", { headers: { "content-type": "image/png" } });
    const asked = answering({ "/__akan_native/file/abc.png": picture(), "/plants/rose.png": picture() });
    const file = { url: "/__akan_native/file/abc.png", mime: "image/png", size: 1 };
    await schedule({ image: file, imageUrl: "/plants/rose.png" }, { imageUrl: "/plants/rose.png" });
    expect(asked.mock.calls.map(([url]) => url as unknown as string)).toEqual([file.url, "/plants/rose.png"]);
    expect(sent.map(({ imageUrl }) => imageUrl)).toEqual([PNG, PNG]);
    expect(sent.some((notification) => "image" in notification)).toBe(false);
  });

  test("nobody can read is left out, the notification is not", async () => {
    drawing();
    const sent = onHost("ios");
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    restore.push(() => warn.mockRestore());
    answering({
      "/gone.png": new Response("", { status: 404 }),
      "/page": new Response("<html>", { headers: { "content-type": "text/html" } }),
      "/huge.png": new Response("p", { headers: { "content-length": String(26 * 1024 * 1024) } }),
    });
    await schedule(
      ...["/gone.png", "/page", "/huge.png", "https://elsewhere.test/a.png"].map((imageUrl) => ({ imageUrl })),
    );
    expect(sent.map(({ id }) => Number(id)).sort()).toEqual([1, 2, 3, 4]);
    expect(sent.some((notification) => "imageUrl" in notification)).toBe(false);
    expect(warn.mock.calls.map(([line]) => String(line)).sort()).toEqual(
      [1, 2, 3, 4].map((id) => `[akan-native] local-notifications: ${id} is shown without its picture`),
    );
  });
});

test("what is no picture, no address and no name of a sound never reaches the host", async () => {
  const sent = onHost("ios");
  const refused = async (extra: Record<string, unknown>) => {
    const error = await schedule(extra as never).catch((e: unknown) => e);
    return isAkanNativeError(error, "INVALID_ARGS") ? error.message : "accepted";
  };
  for (const image of ["65f0c0", 7, null, {}, { url: "" }, { id: "65f0c0" }])
    expect(await refused({ image })).toContain("notifications[0].image must be");
  for (const imageUrl of ["", 7, null])
    expect(await refused({ imageUrl })).toContain("notifications[0].imageUrl must be");
  for (const sound of ["", "ding.wav", "Ding", "../ding", "sounds/ding", 7, null])
    expect(await refused({ sound })).toContain("notifications[0].sound must name");
  expect(sent).toEqual([]);
  await schedule({ sound: "new_order2", group: "chat-7" });
  expect(sent[0]).toMatchObject({ sound: "new_order2", group: "chat-7" });
});

test("isSupported says what a system shows, and still answers for the calls", () => {
  const shown = () => EXTRAS.filter((extra) => ln.isSupported(extra));
  for (const platform of ["ios", "android"] as const) {
    onHost(platform);
    expect(shown()).toEqual(EXTRAS);
    expect([ln.isSupported("schedule"), ln.isSupported("cancel")]).toEqual([true, false]);
    host?.uninstall();
  }
  onHost("windows");
  expect(shown()).toEqual(["buttons", "image"]);
  host?.uninstall();
  onHost("linux");
  expect(shown()).toEqual(["buttons", "image", "sound"]);
  host?.uninstall();
  host = installMockHost({ platform: "ios", plugins: {} });
  expect(shown()).toEqual([]);
});

describe("in a browser", () => {
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  class Chromes {
    static permission = "granted";
    onclick = null;
    onclose = null;
    image = "";
    constructor(title: string, options: Record<string, unknown>) {
      shown.push({ title, options });
    }
    close() {}
  }
  Object.defineProperty(Chromes.prototype, "image", { value: "", configurable: true });
  const g = globalThis as { Notification?: unknown };

  beforeEach(() => {
    shown.length = 0;
    g.Notification = Chromes;
    host = installMockHost({ platform: "web" });
  });
  afterEach(() => {
    resetWebState();
    delete g.Notification;
  });

  test("the address goes to the browser as it is, and nothing else does", async () => {
    drawing();
    const asked = answering({});
    const button = [{ id: "a", title: "A" }] as const;
    await schedule(
      { imageUrl: "https://elsewhere.test/a.png", sound: "ding", group: "g", buttons: button },
      { image: new Blob(["a"], { type: "image/png" }) },
    );
    expect(asked).not.toHaveBeenCalled();
    expect(shown.map(({ options }) => options)).toEqual([
      { body: "", tag: "akan-native-1", image: "https://elsewhere.test/a.png" },
      { body: "", tag: "akan-native-2", image: PNG },
    ]);
  });

  test("a picture is not what getPending answers, and only Chromium's browsers show one", async () => {
    await schedule({ imageUrl: "/a.png", at: Date.now() + 60_000 });
    expect((await ln.getPending()).notifications.map((n) => Object.keys(n).sort())).toEqual([
      ["at", "body", "id", "title"],
    ]);
    expect(EXTRAS.filter((extra) => ln.isSupported(extra))).toEqual(["image"]);
    g.Notification = class {
      static permission = "granted";
    };
    expect(EXTRAS.filter((extra) => ln.isSupported(extra))).toEqual([]);
  });
});

describe("on a desktop", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function setup() {
    const root = mkdtempSync(join(tmpdir(), "akan-native-extras-"));
    roots.push(root);
    const added: Record<string, unknown>[] = [];
    const [pending, delivered] = [new Set<number>(), new Set<number>()];
    const atStart: ((event: NativeEvent) => void)[] = [];
    let refuses = false;
    const request = (id: number) => ({ id: String(id), ours: true, title: "T", body: "", data: null });
    const start = () =>
      createDispatcher([createDesktopNotifications("win32")], {
        app: { id: "dev.test", name: "Test", version: "1.0.0", build: 1 },
        appDataDir: join(root, "data"),
        appLocalDataDir: join(root, "local"),
        emit: () => {},
        registerFile: () => ({ url: "", mime: "", size: 0 }),
        onNativeEvent: (type, listener) => {
          if (type === "init") atStart.push(listener);
          return () => {};
        },
        shell: async (op, args) => {
          if (op === "notify.status") return { status: 2 };
          if (op === "notify.pending") return [...pending].map(request);
          if (op === "notify.delivered") return [...delivered].map(request);
          const { ids = [] } = (args ?? {}) as { ids?: string[] };
          if (op === "notify.removePending") for (const gone of ids) pending.delete(Number(gone));
          if (op === "notify.removeDelivered") for (const gone of ids) delivered.delete(Number(gone));
          if (op !== "notify.add") return null;
          if (refuses) throw new Error("INVALID_ARGS: too much");
          for (const item of (args?.items ?? []) as { id: number }[]) {
            added.push(item);
            pending.add(item.id);
          }
          return null;
        },
      });
    const dispatcher = start();
    const call = (method: string, args: Record<string, unknown> = {}) =>
      dispatcher.handle(JSON.stringify({ v: 1, id: 1, plugin: "local-notifications", method, args }));
    const add = (id: number, extra: Record<string, unknown>) =>
      call("schedule", { notifications: [{ id, title: "T", body: "", at: Date.now() + 60_000, ...extra }] });
    const dir = noticePicturesDir({ appLocalDataDir: join(root, "local") });
    const files = () => (existsSync(dir) ? readdirSync(dir).sort() : []);
    const age = () => {
      for (const file of files()) utimesSync(join(dir, file), 1, 1);
    };
    const restart = async () => {
      atStart.length = 0;
      start();
      for (const listener of atStart) listener({ type: "init" });
      await Bun.sleep(5);
    };
    return { add, call, added, pending, delivered, restart, files, age, refuse: () => (refuses = true) };
  }
  const png = (text: string) => `data:image/png;base64,${btoa(text)}`;

  test("a picture is a file by the time the shell hears of it, and a sound a name", async () => {
    const { add, added, files } = setup();
    expect(await add(7, { imageUrl: png("one"), sound: "ding" })).toMatchObject({ ok: true });
    const image = String(added[0]?.image);
    expect(image).toMatch(/^file:\/\/\/.*\/7-[a-z0-9]+\.png$/);
    expect(readFileSync(fileURLToPath(image), "utf8")).toBe("one");
    expect(added[0]).toMatchObject({ id: 7, sound: "ding" });
    expect(files()).toHaveLength(1);
    await add(8, {});
    expect(Object.keys(added[1] ?? {}).sort()).toEqual(["at", "body", "id", "title"]);
  });

  test("nothing but a picture the page drew becomes a file", async () => {
    const { add, files } = setup();
    for (const image of [
      "/etc/passwd",
      "file:///etc/passwd",
      "https://a.test/a.png",
      "data:text/html;base64,YQ==",
      `${png("a")}\n`,
    ])
      expect(await add(7, { imageUrl: image })).toMatchObject({ ok: false, error: { code: "INVALID_ARGS" } });
    expect(await add(7, { sound: "../../ding" })).toMatchObject({ ok: false, error: { code: "INVALID_ARGS" } });
    expect(files()).toEqual([]);
  });

  test("a picture goes with its notification, and one id has the shown one's and the coming one's", async () => {
    const { add, pending, delivered, files, age } = setup();
    await add(1, { imageUrl: png("a") });
    await add(-2, { imageUrl: png("b") });
    pending.delete(1);
    delivered.add(1);
    age();
    await add(1, { imageUrl: png("c") });
    expect(files().map((name) => name.slice(0, name.lastIndexOf("-")))).toEqual(["-2", "1", "1"]);
    age();
    await add(1, { imageUrl: png("d") });
    expect(files()).toHaveLength(3);
    for (const gone of [pending, delivered]) gone.clear();
    await add(3, { imageUrl: png("e") });
    expect(files().map((name) => name.slice(0, name.lastIndexOf("-")))).toEqual(["3"]);
  });

  test("a picture goes with a cancelled notification and with a cleared one", async () => {
    const { add, call, pending, delivered, files } = setup();
    for (const id of [1, 2, 3]) await add(id, { imageUrl: png(String(id)) });
    await call("cancel", { ids: [1] });
    expect(files()).toHaveLength(2);
    pending.clear();
    for (const id of [2, 3]) delivered.add(id);
    await call("removeDelivered", { ids: [2] });
    expect(files()).toHaveLength(1);
    await call("removeAllDelivered");
    expect(files()).toEqual([]);
  });

  test("one the shell refused leaves nothing, and the next start clears what the last one left", async () => {
    const { add, pending, restart, files, refuse } = setup();
    await add(1, { imageUrl: png("a") });
    await restart();
    expect(files()).toHaveLength(1);
    pending.clear();
    await restart();
    expect(files()).toEqual([]);
    refuse();
    expect(await add(2, { imageUrl: png("b") })).toMatchObject({ ok: false });
    expect(files()).toEqual([]);
  });
});
