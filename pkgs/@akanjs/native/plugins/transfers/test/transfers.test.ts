import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { until as untilTime } from "../../../../../akanjs/test/until.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import {
  type DesktopBackgroundOutcome,
  type DesktopBackgroundWork,
  setDesktopBackground,
} from "../../../packages/desktop/src/background.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { DesktopAccountOwner } from "../../account/src/desktopAccount.ts";
import { checkPlan } from "../src/common.ts";
import { createDesktopTransfers } from "../src/desktop.ts";
import { type TransferEnd, transfers } from "../src/index.ts";

const FILE = new Uint8Array(300_000).map((_, i) => (i * 31) % 251);
const ETAG = '"v1"';

/** What the server saw, newest last. */
let seen: { path: string; method: string; headers: Record<string, string>; body: Uint8Array }[] = [];
/** The next answers to /flaky end after so many bytes. */
let cuts: number[] = [];
/** Where the app started last keeps what has arrived of a download. */
let partsDir = "";
/** Whether an answer that would end early stays open instead. */
let isHeld = false;
/** The next answers to /part, 201 once there are none left. */
let refusals: number[] = [];
/** How often the other end left /flood, which never ends by itself. */
let hungUp = 0;
let etag = ETAG;
let server: ReturnType<typeof Bun.serve>;
let origin = "";

const enqueueMegabyte = (controller: ReadableStreamDefaultController) => controller.enqueue(new Uint8Array(1 << 20));

const hasArrived = (bytes: number) =>
  readdirSync(partsDir).some((name) => name.endsWith(".part") && statSync(join(partsDir, name)).size === bytes);

const answer = (from: number, end: number, status: number) =>
  new Response(
    new ReadableStream({
      async start(controller) {
        controller.enqueue(FILE.slice(from, end));
        if (end === FILE.length) return controller.close();
        await until(() => hasArrived(end) && !isHeld);
        controller.error(new Error("cut"));
      },
    }),
    { status, headers: { "content-length": String(FILE.length - from), etag } },
  );

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    error: () => new Response(null, { status: 500 }),
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const headers = Object.fromEntries(request.headers);
      seen.push({ path: pathname, method: request.method, headers, body: new Uint8Array(await request.arrayBuffer()) });
      if (pathname === "/file") return new Response(FILE);
      if (pathname === "/away") return Response.redirect(`${origin}/file`, 302);
      if (pathname === "/outside") return Response.redirect("http://127.0.0.2:9/file", 302);
      if (pathname === "/slow") {
        await Bun.sleep(5000);
        return new Response(FILE);
      }
      if (pathname === "/flood") {
        const [pull, cancel] = [enqueueMegabyte, () => void (hungUp += 1)];
        return new Response(new ReadableStream({ pull, cancel }));
      }
      if (pathname === "/flaky") {
        const from = headers["if-range"] === etag ? Number(/bytes=(\d+)-/.exec(headers.range ?? "")?.[1] ?? 0) : 0;
        return answer(from, Math.min(from + (cuts.shift() ?? FILE.length), FILE.length), from ? 206 : 200);
      }
      if (pathname === "/upload") return new Response(`got ${seen.at(-1)?.body.length}`, { status: 201 });
      if (pathname === "/part") return new Response(`answer ${seen.length}`, { status: refusals.shift() ?? 201 });
      return new Response("no", { status: 404 });
    },
  });
  origin = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));

const quits: (() => void)[] = [];
let host: MockHost | null = null;
afterEach(() => {
  for (const quit of quits.splice(0)) quit();
  host?.uninstall();
  host = null;
  seen = [];
  cuts = [];
  isHeld = false;
  refusals = [];
  etag = ETAG;
});

const folder = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "akan-transfers-")));
  for (const name of ["data", "cache", "state"]) mkdirSync(join(root, name));
  return root;
};

/** The plugin as the desktop host runs it: `page` says whether a window listens. */
const start = (root: string, page = { listens: true }) => {
  partsDir = join(root, "state/transfers");
  const ends: TransferEnd[] = [];
  const told: { bytes: number; total: number | null }[] = [];
  const emit = (event: string, data: unknown) => {
    if (!page.listens) return [];
    if (event === "end") ends.push(data as TransferEnd);
    else told.push(data as { bytes: number; total: number | null });
    return [1];
  };
  const ctx = {
    app: { id: "dev.test" },
    dev: false,
    appLocalDataDir: join(root, "state"),
    scope: { allow: [{ url: `${origin}/*` }], deny: [] },
    emit,
    onQuit: (quit: () => void) => quits.push(quit),
  } as unknown as DesktopContext;
  const plugin = createDesktopTransfers({
    dirsFor: () => ({
      data: join(root, "data"),
      cache: join(root, "cache"),
      documents: join(root, "data"),
      temp: join(root, "cache"),
    }),
    retryAfter: 10,
    pageStarts: 10,
  });
  void plugin.setup?.(ctx);
  const call = async (method: string, args?: unknown) =>
    (await (plugin.methods as Record<string, (args: unknown, ctx: DesktopContext) => unknown>)[method]?.(
      args,
      ctx,
    )) as {
      id: string;
      transfers: { id: string; state: string; bytes: number }[];
    };
  const listen = () => plugin.events?.end?.((end) => emit("end", end), ctx);
  const ended = async (count = 1) => {
    await until(() => ends.length >= count);
    return ends;
  };
  return { call, ends, ended, told, listen, page };
};

const signedIn = () => {
  const owner = new DesktopAccountOwner(join(folder(), "account.json"));
  owner.set("ann", false);
  return {
    left: () => owner.left(),
    signOut: () => owner.set(null, true),
    [Symbol.dispose]: () => owner.set(null, true),
  };
};

const until = (seen: () => boolean | Promise<boolean>) => untilTime(seen, 10_000, 10);

const codeOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: { code?: string }) => error.code,
  );

describe("a download", () => {
  test("arrives whole in a folder it makes, over a redirect inside the scope", async () => {
    const root = folder();
    const app = start(root);
    const { id } = await app.call("download", {
      url: `${origin}/away`,
      headers: { Authorization: "Bearer x" },
      to: { base: "data", path: "maps/seoul.zip" },
    });
    expect(await app.ended()).toEqual([
      {
        id,
        kind: "download",
        url: `${origin}/away`,
        file: { base: "data", path: "maps/seoul.zip" },
        result: "done",
        status: 200,
      },
    ]);
    expect(new Uint8Array(readFileSync(join(root, "data/maps/seoul.zip")))).toEqual(FILE);
    expect(app.told.at(-1)).toMatchObject({ id, bytes: FILE.length, total: FILE.length });
    expect(seen.at(-1)?.headers.authorization).toBe("Bearer x");
    expect(readdirSync(join(root, "state/transfers"))).toEqual([]);
  });

  test("goes on where the connection broke, and starts over when the file is another one by now", async () => {
    const root = folder();
    const app = start(root);
    cuts = [100_000, 50_000];
    await app.call("download", { url: `${origin}/flaky`, to: { base: "data", path: "a" } });
    expect((await app.ended())[0]).toMatchObject({ result: "done", status: 206 });
    expect(new Uint8Array(readFileSync(join(root, "data/a")))).toEqual(FILE);
    expect(seen.map(({ headers }) => headers.range)).toEqual([undefined, "bytes=100000-", "bytes=150000-"]);

    seen = [];
    cuts = [100_000];
    await app.call("download", { url: `${origin}/flaky`, to: { base: "data", path: "b" } });
    while (!seen.length) await Bun.sleep(1);
    etag = '"v2"';
    expect((await app.ended(2))[1]).toMatchObject({ result: "done", status: 200 });
    expect(new Uint8Array(readFileSync(join(root, "data/b")))).toEqual(FILE);
  });

  test("an answer that is no file writes none, and a redirect out of the scope is refused", async () => {
    const root = folder();
    const app = start(root);
    await app.call("download", { url: `${origin}/gone`, to: { base: "data", path: "a" } });
    expect((await app.ended())[0]).toMatchObject({ result: "failed", status: 404 });
    await app.call("download", { url: `${origin}/outside`, to: { base: "data", path: "a" } });
    expect((await app.ended(2))[1]).toMatchObject({
      result: "failed",
      error: expect.stringContaining("outside the app's capabilities"),
    });
    expect(readdirSync(join(root, "data"))).toEqual([]);
  });

  test("never takes the place of a folder", async () => {
    const root = folder();
    mkdirSync(join(root, "data/maps"));
    writeFileSync(join(root, "data/maps/seoul"), "kept");
    const app = start(root);
    const to = { base: "data", path: "maps" };
    expect(await codeOf(app.call("download", { url: `${origin}/file`, to }))).toBe("INVALID_ARGS");
    expect(seen).toEqual([]);
    expect(readFileSync(join(root, "data/maps/seoul"), "utf8")).toBe("kept");

    await app.call("download", { url: `${origin}/file`, to: { base: "data", path: "later" } });
    mkdirSync(join(root, "data/later"));
    expect((await app.ended())[0]).toMatchObject({ result: "failed" });
    expect(readdirSync(join(root, "data/later"))).toEqual([]);
  });

  test("goes on beside a record that cannot be read, which is dropped", async () => {
    const root = folder();
    const first = start(root);
    const { id } = await first.call("download", { url: `${origin}/slow`, to: { base: "data", path: "a" } });
    for (const quit of quits.splice(0)) quit();
    const records = join(root, "state/transfers");
    for (const [name, text] of Object.entries({ torn: '{"id":', empty: "{}", other: `{"id":"${id}"}` }))
      writeFileSync(join(records, `${name}.json`), text);
    writeFileSync(join(records, "torn.part"), "half");
    const second = start(root);
    expect((await second.call("list")).transfers).toMatchObject([{ id, state: "waiting" }]);
    expect(readdirSync(records)).toEqual([`${id}.json`]);
  });

  test("goes on after the app quit, and its end waits for a page", async () => {
    const root = folder();
    const first = start(root, { listens: false });
    cuts = [100_000];
    isHeld = true;
    const { id } = await first.call("download", { url: `${origin}/flaky`, to: { base: "cache", path: "a" } });
    await until(async () => (await first.call("list")).transfers[0]?.bytes === 100_000);
    for (const quit of quits.splice(0)) quit();
    isHeld = false;

    const second = start(root, { listens: false });
    await until(async () => !(await second.call("list")).transfers.length);
    expect(second.ends).toEqual([]);
    expect(seen.at(-1)?.headers.range).toBe("bytes=100000-");

    const third = start(root);
    third.listen();
    expect(third.ends).toMatchObject([{ id, result: "done" }]);
    third.listen();
    expect(third.ends).toHaveLength(1);
  });

  test("ends in the app's background page when no page listens, and stays for a page when that fails", async () => {
    const root = folder();
    const app = start(root);
    app.page.listens = false;
    const told: DesktopBackgroundWork[] = [];
    const outcomes: DesktopBackgroundOutcome[] = ["new", "failed"];
    setDesktopBackground({
      schedule: {},
      handles: (kind) => kind === "transfer",
      run: async (work) => {
        told.push(work);
        return outcomes.shift() ?? "failed";
      },
      opened: async () => false,
    });
    try {
      const { id } = await app.call("download", { url: `${origin}/file`, to: { base: "data", path: "one" } });
      await until(() => told.length === 1);
      expect(told[0]).toMatchObject({ kind: "transfer", data: { id, result: "done" } });
      const later = await app.call("download", { url: `${origin}/file`, to: { base: "data", path: "two" } });
      await until(() => told.length === 2);
      app.page.listens = true;
      app.listen();
      expect((await app.ended()).map((end) => end.id)).toEqual([later.id]);
    } finally {
      setDesktopBackground(null);
    }
  });

  test("is paused, listed, resumed and cancelled", async () => {
    const root = folder();
    const app = start(root);
    const { id } = await app.call("download", { url: `${origin}/slow`, to: { base: "data", path: "a" } });
    await app.call("pause", { id });
    expect((await app.call("list")).transfers).toMatchObject([{ id, state: "paused", bytes: 0 }]);
    await app.call("resume", { id });
    expect((await app.call("list")).transfers[0]?.state).toBe("waiting");
    await app.call("cancel", { id });
    expect(app.ends).toMatchObject([{ id, result: "cancelled" }]);
    expect((await app.call("list")).transfers).toEqual([]);
    expect(await codeOf(app.call("pause", { id }))).toBe("NOT_FOUND");
  });

  test("stays paused when a piece of it was just on its way to the disk, and can be resumed", async () => {
    const app = start(folder());
    const { id } = await app.call("download", { url: `${origin}/flood`, to: { base: "data", path: "a" } });
    for (let pauses = 1; pauses <= 20; pauses++) {
      const told = app.told.length;
      await until(() => app.told.length > told);
      const left = hungUp;
      await app.call("pause", { id });
      await until(() => hungUp > left);
      expect((await app.call("list")).transfers[0]?.state).toBe("paused");
      await app.call("resume", { id });
    }
    await app.call("cancel", { id });
  });
});

describe("an upload", () => {
  test("sends the file as the body, or as a field of a form, and hands back the answer", async () => {
    const root = folder();
    writeFileSync(join(root, "data/a.jpg"), FILE);
    const app = start(root);
    const from = { base: "data", path: "a.jpg" };
    await app.call("upload", { url: `${origin}/upload`, method: "PUT", from });
    expect((await app.ended())[0]).toMatchObject({ kind: "upload", result: "done", status: 201, body: "got 300000" });
    expect(seen[0]).toMatchObject({ method: "PUT" });
    expect(seen[0]?.headers).toMatchObject({ "content-type": "application/octet-stream", "content-length": "300000" });
    expect(seen[0]?.body).toEqual(FILE);

    await app.call("upload", {
      url: `${origin}/upload`,
      from,
      form: { field: "files", fileName: 'my "a".jpg', type: "image/jpeg", fields: { note: "hi" } },
    });
    await app.ended(2);
    const sent = seen[1];
    const form = await new Response(sent?.body.slice(), {
      headers: { "content-type": sent?.headers["content-type"] ?? "" },
    }).formData();
    expect(form.get("note")).toBe("hi");
    const file = form.get("files") as File;
    expect(file.type).toBe("image/jpeg");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(FILE);
    expect(sent?.headers["content-length"]).toBe(String(sent?.body.length));
    expect(readFileSync(join(root, "data/a.jpg")).length).toBe(FILE.length);
  });

  const partsOf = async () =>
    await Promise.all(
      seen.map(async ({ body, headers }) => {
        const type = headers["content-type"] ?? "";
        const form = await new Response(body.slice(), { headers: { "content-type": type } }).formData();
        return [form.get("key"), form.get("index"), (form.get("part") as File).size];
      }),
    );
  const inParts = (size = 128_000) => ({
    url: `${origin}/part`,
    from: { base: "cache", path: "film" },
    form: { field: "part", fields: { key: "k" } },
    parts: { size, field: "index" },
  });

  test("in parts sends each once more only when the server asks for it, and goes on after a quit", async () => {
    const root = folder();
    writeFileSync(join(root, "cache/film"), FILE);
    refusals = [201, 503];
    const app = start(root);
    await app.call("upload", inParts());
    expect((await app.ended())[0]).toMatchObject({ result: "done", status: 201, body: "answer 4" });
    expect(await partsOf()).toEqual([
      ["k", "0", 128_000],
      ["k", "1", 128_000],
      ["k", "1", 128_000],
      ["k", "2", 44_000],
    ]);
    expect(app.told.at(-1)).toMatchObject({ bytes: 300_000, total: 300_000 });
    expect(app.told.map(({ bytes }) => bytes)).toEqual(app.told.map(({ bytes }) => bytes).toSorted((a, b) => a - b));

    seen = [];
    refusals = [201, ...Array.from({ length: 200 }, () => 500)];
    await app.call("upload", inParts());
    await until(() => seen.length > 2);
    for (const quit of quits.splice(0)) quit();
    seen = [];
    refusals = [];
    const next = start(root);
    expect((await next.ended())[0]).toMatchObject({ result: "done" });
    expect((await partsOf()).map(([, index]) => index)).toEqual(["1", "2"]);
  });

  test("to forget deletes its file and tells no end; a refused one is listed until it is cancelled", async () => {
    const root = folder();
    const film = join(root, "cache/film");
    writeFileSync(film, FILE);
    const app = start(root);
    await app.call("upload", { ...inParts(), forget: true });
    await until(() => !existsSync(film) && !readdirSync(join(root, "state/transfers")).length);

    writeFileSync(film, FILE);
    seen = [];
    refusals = [401];
    const { id } = await app.call("upload", { ...inParts(), forget: true });
    await until(() => !existsSync(film));
    expect(seen.length).toBe(1);
    for (const quit of quits.splice(0)) quit();
    const next = start(root);
    next.listen();
    expect((await next.call("list")).transfers).toMatchObject([{ id, state: "failed" }]);
    expect(await codeOf(next.call("pause", { id }))).toBe("NOT_FOUND");
    await next.call("cancel", { id });
    expect((await next.call("list")).transfers).toEqual([]);
    expect(readdirSync(join(root, "state/transfers"))).toEqual([]);
    expect([...app.ends, ...next.ends]).toEqual([]);
  });

  test("goes with the person who asked for it, no end told, its file too when it was to forget it", async () => {
    using account = signedIn();
    const root = folder();
    for (const name of ["kept.bin", "sent.bin"]) writeFileSync(join(root, "data", name), FILE);
    const app = start(root);
    app.listen();
    const from = (path: string) => ({ url: `${origin}/slow`, from: { base: "data", path } });
    await app.call("upload", from("kept.bin"));
    await app.call("upload", { ...from("sent.bin"), forget: true });
    await app.call("download", { url: `${origin}/slow`, to: { base: "data", path: "slow.bin" } });
    expect(await account.left()).toEqual({ transfer: 3 });
    await account.signOut();
    expect(await account.left()).toEqual({});
    expect((await app.call("list")).transfers).toEqual([]);
    expect(readdirSync(join(root, "state/transfers"))).toEqual([]);
    await until(() => !existsSync(join(root, "data/sent.bin")));
    expect(existsSync(join(root, "data/kept.bin"))).toBe(true);
    expect(app.ends).toEqual([]);
  });

  test("in more than a thousand parts is refused", async () => {
    const root = folder();
    writeFileSync(join(root, "cache/film"), FILE);
    expect(await codeOf(start(root).call("upload", inParts(299)))).toBe("INVALID_ARGS");
  });

  test("a file that is not there and a URL outside the scope are refused at once", async () => {
    const root = folder();
    const app = start(root);
    const from = { base: "data", path: "a.jpg" };
    expect(await codeOf(app.call("upload", { url: `${origin}/upload`, from }))).toBe("NOT_FOUND");
    expect(await codeOf(app.call("upload", { url: "https://elsewhere.test/", from }))).toBe("NOT_ALLOWED");
    expect(seen).toEqual([]);
  });
});

test("a plan takes no path out of its base, no header of the connection and no second Content-Type", () => {
  const url = "https://a.test/f";
  const to = { base: "data", path: "a" };
  const refused = (kind: "download" | "upload", args: unknown) => {
    try {
      checkPlan(kind, args);
      return null;
    } catch (error) {
      return (error as { code?: string }).code;
    }
  };
  for (const path of ["../a", "/a", "a/../../b", "", "a\\b", "."])
    expect(refused("download", { url, to: { base: "data", path } })).toBe("INVALID_ARGS");
  expect(refused("download", { url, to: { base: "documents", path: "a" } })).toBe("INVALID_ARGS");
  expect(refused("download", { url, to, headers: { Range: "bytes=1-" } })).toBe("INVALID_ARGS");
  expect(refused("download", { url, to, headers: { Host: "b.test" } })).toBe("INVALID_ARGS");
  expect(refused("upload", { url, from: to, form: { field: "f" }, headers: { "content-type": "x" } })).toBe(
    "INVALID_ARGS",
  );
  const form = { field: "f" };
  expect(refused("upload", { url, from: to, parts: { size: 1, field: "i" } })).toBe("INVALID_ARGS");
  for (const size of [0, 1.5, "8"])
    expect(refused("upload", { url, from: to, form, parts: { size, field: "i" } })).toBe("INVALID_ARGS");
  expect(checkPlan("download", { url, to: { base: "data", path: "./b//c" }, title: "Map" })).toMatchObject({
    file: { base: "data", path: "b/c" },
    network: "any",
    title: "Map",
  });
});

test("the page sends the URL in the form the scope is matched against, and a browser refuses", async () => {
  host = installMockHost({ plugins: { transfers: { methods: { download: () => ({ id: "1" }) } } } });
  await transfers.download({ url: "HTTPS://A.test:443/x/../f", to: { base: "data", path: "a" } });
  expect(host.requests.at(-1)?.args).toMatchObject({ url: "https://a.test/f" });
  host.uninstall();
  host = null;
  expect(transfers.isSupported("download")).toBe(false);
  expect(await codeOf(transfers.download({ url: "https://a.test/f", to: { base: "data", path: "a" } }))).toBe(
    "UNSUPPORTED",
  );
});
