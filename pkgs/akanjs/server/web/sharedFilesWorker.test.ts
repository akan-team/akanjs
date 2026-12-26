import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { shareTarget, toManifestJson } from "akanjs/client";
import { incoming } from "akanjs/client/native/incoming";
import { SharedFilesRegistration } from "../shared/sharedFilesRegistration";
import { SharedFilesWorker } from "./sharedFilesWorker";

interface Kept {
  id: string;
  files: { name: string; blob: Blob }[];
  account?: string;
}

const target = shareTarget("/en/incoming?tab=new", { files: ["image/*", "application/pdf"], maxFiles: 2 });
const page = "https://app.example/en/incoming?tab=new";
const globals = globalThis as { window?: unknown; indexedDB?: unknown };
const original = { window: globals.window, indexedDB: globals.indexedDB };
let rows: Map<string, Kept>;
let isFull: boolean;
let host: MockHost | null = null;

const asked = (result: () => unknown) => {
  const request: { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
  queueMicrotask(() => {
    try {
      request.result = result();
      request.onsuccess?.();
    } catch (error) {
      request.error = error;
      request.onerror?.();
    }
  });
  return request;
};

/** As in a browser, a row is written when its transaction ends, and that is when a full disk is found out. */
const transaction = () => {
  const written: Kept[] = [];
  const deleted: string[] = [];
  const own: { error: Error | null; oncomplete?: () => void; onabort?: () => void } = { error: null };
  setTimeout(() => {
    if (isFull && written.some(({ files }) => files.length)) {
      own.error = new Error("QuotaExceededError");
      own.onabort?.();
      return;
    }
    for (const row of written) rows.set(row.id, row);
    for (const id of deleted) rows.delete(id);
    own.oncomplete?.();
  });
  const store = {
    transaction: own,
    getAll: () => asked(() => [...rows.values()]),
    delete: (id: string) => asked(() => void deleted.push(id)),
    put: (row: Kept) => asked(() => void written.push(row)),
  };
  return { objectStore: () => store };
};

beforeEach(() => {
  rows = new Map();
  isFull = false;
  host = installMockHost({ platform: "web" });
  const window = {
    localStorage: { getItem: () => null },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.assign(globals, {
    window,
    indexedDB: {
      open: () => asked(() => ({ transaction })),
      databases: async () => [{ name: "akan-incoming" }],
    },
  });
});

afterEach(() => {
  host?.uninstall();
  host = null;
  Object.assign(globals, original);
});

/** The worker as the registration of `target` starts it; null: it leaves the request to the network. */
const workerOf = ({ action }: { action: string }) => {
  const [, script = ""] =
    /register\(("[^"]*")/.exec(SharedFilesRegistration.scriptOf({ shareTarget: target }) ?? "") ?? [];
  const handlers = new Map<string, (event: object) => void>();
  new Function("location", "registration", "addEventListener", "skipWaiting", SharedFilesWorker.script)(
    new URL(JSON.parse(script) as string, page),
    { scope: new URL(action.split("?")[0] ?? "", page).href },
    (type: string, handler: (event: object) => void) => handlers.set(type, handler),
    () => undefined,
  );
  return async (url: string, { form, method = "POST", destination = "document" }: Posted = {}) => {
    let answer: Promise<Response> | null = null;
    const formData = async () => form ?? new FormData();
    handlers.get("fetch")?.({
      request: { url: new URL(url, page).href, method, destination, formData },
      respondWith: (response: Promise<Response>) => (answer = response),
    });
    return await (answer as Promise<Response> | null);
  };
};

interface Posted {
  form?: FormData;
  method?: string;
  destination?: string;
}

const formOf = (files: File[], words: { [name: string]: string } = {}) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(words)) form.set(name, value);
  for (const file of files) form.append("akan-share-files", file);
  return form;
};

test("a manifest takes files by a post to a path under the page, and text alone by the page itself", () => {
  expect(toManifestJson({ shareTarget: shareTarget("/incoming/", { files: ["image/*"] }) })).toEqual({
    share_target: {
      action: "/incoming/_akan/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "akan-share-title",
        text: "akan-share-text",
        url: "akan-share-url",
        files: [{ name: "akan-share-files", accept: ["image/*"] }],
      },
    },
  });
  expect(target.action).toBe("/en/incoming/_akan/share?tab=new");
  expect(shareTarget("/", { files: ["image/*"] }).action).toBe("/_akan/share");
  expect(shareTarget("/incoming", { files: [] })).toMatchObject({ action: "/incoming", method: "GET" });
});

test("the version a page names is the script's: a browser that has the worker takes a changed one with the next page", () => {
  expect(SharedFilesRegistration.version).toBe(Bun.hash(SharedFilesWorker.script).toString(36));
});

test("a page registers the worker for that path alone, and only for a target of ours that takes files", () => {
  const script = SharedFilesRegistration.scriptOf({ shareTarget: target });
  expect(script).toContain('register("/en/incoming/_akan/share.js?type=image%2F*&type=application%2Fpdf&max=2&v=');
  expect(script).toContain('{"scope":"/en/incoming/_akan/share"}');
  expect(SharedFilesRegistration.scriptOf({})).toBeNull();
  expect(SharedFilesRegistration.scriptOf({ shareTarget: shareTarget("/incoming") })).toBeNull();
  expect(SharedFilesRegistration.scriptOf({ shareTarget: { ...target, action: "/api/take" } })).toBeNull();
  expect(
    SharedFilesRegistration.scriptOf({ shareTarget: { ...target, action: "/</script>/_akan/share" } }),
  ).not.toContain("</script>");
});

describe("the server", () => {
  const ask = (path: string) => SharedFilesWorker.answer(new URL(path, "https://app.example"));

  test("hands out the worker, which may load nothing", () => {
    const response = ask("/en/incoming/_akan/share.js?type=image%2F*");
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toStartWith("text/javascript");
    expect(response?.headers.get("content-security-policy")).toBe("default-src 'none'");
  });

  test("sends a share no worker took to its page, and never to another host", () => {
    const goesTo = (path: string) => {
      const response = ask(path);
      expect(response?.status).toBe(303);
      return new URL(response?.headers.get("location") ?? "", `https://app.example${path}`).href;
    };
    expect(goesTo("/en/incoming/_akan/share?tab=new")).toBe(page);
    expect(goesTo("/_akan/share")).toBe("https://app.example/");
    expect(goesTo("//evil.example/_akan/share")).toStartWith("https://app.example/");
    expect(goesTo("/https://evil.example/_akan/share")).toStartWith("https://app.example/");
  });

  test("leaves every other path to the site", () => {
    expect(ask("/en/incoming")).toBeNull();
    expect(ask("/en/incoming/_akan/share/more")).toBeNull();
    expect(ask("/_akan/shared")).toBeNull();
  });
});

describe("the worker", () => {
  const png = (name: string) => new File(["png"], name, { type: "image/png" });

  test("keeps a share where the page finds it, and goes on to the page", async () => {
    const post = workerOf(target);
    const form = formOf([png("cat.png")], {
      "akan-share-title": "Cats",
      "akan-share-text": "Look https://example.com/cat",
    });
    const answer = await post(target.action, { form });
    expect(answer?.status).toBe(303);
    expect(answer?.headers.get("location")).toBe(page);
    const { items } = await incoming.list();
    expect(items).toEqual([
      {
        id: expect.any(String),
        kind: "share",
        at: expect.any(Number),
        title: "Cats",
        text: "Look",
        url: "https://example.com/cat",
        files: [{ name: "cat.png", mime: "image/png", size: 3, url: expect.stringContaining("blob:") }],
        skipped: [],
      },
    ]);
    await incoming.done({ id: items[0]?.id ?? "" });
    expect(rows.size).toBe(0);
  });

  test("tells a page that is open: a film is kept long after the page of the next share opened", async () => {
    const heard = Promise.withResolvers<void>();
    const stop = incoming.listen("changed", () => heard.resolve());
    await workerOf(target)(target.action, { form: formOf([png("cat.png")]) });
    await heard.promise;
    expect((await incoming.list()).items).toHaveLength(1);
    stop();
  });

  test("names what it leaves out: another type, one too many, one there is no room for", async () => {
    const post = workerOf(target);
    const files = [
      new File(["<p>"], "../../page.html", { type: "text/html" }),
      png("a\\b\u0000.png"),
      png(".."),
      png("c"),
    ];
    await post(target.action, { form: formOf(files) });
    const { items } = await incoming.list();
    expect(items[0]?.files.map(({ name }) => name)).toEqual(["b.png", "file"]);
    expect(items[0]?.skipped).toEqual([
      { name: "page.html", reason: "type" },
      { name: "c", reason: "count" },
    ]);
    isFull = true;
    await post(target.action, { form: formOf([png("late.png")]) });
    expect((await incoming.list()).items[1]).toMatchObject({
      files: [],
      skipped: [{ name: "late.png", reason: "size" }],
    });
  });

  test("one the browser could not read, which it hands over empty, is named and not kept", async () => {
    const film = new File([], "film.png", { type: "image/png" });
    await workerOf(target)(target.action, { form: formOf([png("cat.png"), film]) });
    const { items } = await incoming.list();
    expect(items[0]?.files.map(({ name }) => name)).toEqual(["cat.png"]);
    expect(items[0]?.skipped).toEqual([{ name: "film.png", reason: "size" }]);
  });

  test("holds a bounded number of shares, and nothing of an empty form", async () => {
    const post = workerOf(target);
    await post(target.action, { form: formOf([new File([], "")]) });
    expect(rows.size).toBe(0);
    for (let index = 0; index < 105; index++)
      await post(target.action, { form: formOf([], { "akan-share-text": `text ${index}` }) });
    expect(rows.size).toBe(101);
    await post(target.action, { form: formOf([], { "akan-share-text": "x".repeat(1_000_001) }) });
    expect(rows.size).toBe(101);
  });

  test("a share there is no place for is named, until there is one again", async () => {
    const post = workerOf(target);
    const share = (files: File[], text: string) =>
      post(target.action, { form: formOf(files, { "akan-share-text": text }) });
    for (let index = 0; index < 100; index++) await share([], `text ${index}`);
    await share([], "one too many");
    await share([png("cat.png")], "and another");
    const { items } = await incoming.list();
    expect(items.at(-1)).toMatchObject({
      files: [],
      skipped: [
        { name: "text", reason: "size" },
        { name: "cat.png", reason: "size" },
      ],
    });
    expect(items.at(-1)?.text).toBeUndefined();
    expect(items.filter(({ skipped }) => skipped.length)).toHaveLength(1);
    await incoming.done({ id: items[0]?.id ?? "" });
    await share([png("dog.png")], "in its place");
    const later = (await incoming.list()).items.find(({ text }) => text === "in its place");
    expect(later?.files).toHaveLength(1);
  });

  test("what nobody finished in seven days takes no room from a new share", async () => {
    const old = { kind: "share", at: Date.now() - 8 * 24 * 60 * 60 * 1000, skipped: [] };
    const large = Object.defineProperty(new Blob(["film"]), "size", { value: 499 * 1024 * 1024 });
    rows.set("large", { ...old, id: "large", files: [{ name: "film.png", blob: large }] });
    for (let index = 0; index < 100; index++) rows.set(`${index}`, { ...old, id: `${index}`, files: [] });
    const cat = Object.defineProperty(png("cat.png"), "size", { value: 2 * 1024 * 1024 });
    const form = formOf([]);
    form.getAll = () => [cat];
    await workerOf(target)(target.action, { form });
    expect((await incoming.list()).items).toMatchObject([{ files: [{ name: "cat.png" }], skipped: [] }]);
  });

  test("a form it cannot read still opens the page", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => undefined);
    Object.assign(globals, { indexedDB: { open: () => asked(() => Promise.reject(new Error("closed"))) } });
    const answer = await workerOf(target)(target.action, { form: formOf([png("cat.png")]) });
    expect(answer?.headers.get("location")).toBe(page);
    expect(warned).toHaveBeenCalledTimes(1);
    warned.mockRestore();
  });

  test("leaves a frame, a page read and any other path to the network", async () => {
    const post = workerOf(target);
    expect(await post(target.action, { destination: "iframe" })).toBeNull();
    expect(await post(target.action, { destination: "" })).toBeNull();
    expect(await post(target.action, { method: "GET" })).toBeNull();
    expect(await post("/en/incoming/_akan/share.js", {})).toBeNull();
    expect(await post("/en/incoming/_akan/share/more", {})).toBeNull();
  });
});
