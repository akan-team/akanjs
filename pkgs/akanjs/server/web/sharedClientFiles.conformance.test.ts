import { afterAll, afterEach, beforeAll, describe, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import type { Logger } from "akanjs/common";
import type { CacheAdaptor } from "akanjs/service";
import { ConformanceEnv } from "../../test/conformance";
import { TestFolders } from "../../test/testFolders";
import { until } from "../../test/until";
import { ClientFileSeal } from "./clientFileSeal";
import type { ImageOptimizer } from "./imageOptimizer";
import { SharedClientFiles } from "./sharedClientFiles";
import { WebAssetRoutes } from "./webAssetRoutes";
import type { WebRouteContext } from "./webRouteContext";

const HOUR = 60 * 60 * 1000;
const seal = new ClientFileSeal("a secret only the servers of this app hold");
const script = (word: string) => `export const said = ${JSON.stringify(word.repeat(600))};`;

const buildOf = async (files: Record<string, string>) => {
  const { dir } = TestFolders.make("akan-shared-files");
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    await Bun.write(file, text);
    if (!/\.(?:js|css|json)$/.test(name) || text.length < 100) continue;
    await Bun.write(`${file}.br`, brotliCompressSync(text));
    await Bun.write(`${file}.gz`, gzipSync(text));
  }
  return dir;
};

const oldFiles = {
  "client/entry-old.js": script("old"),
  "client/chunks/late-old.js": script("late"),
  "client/small-old.js": "1;",
  "styles/root-old.css": `a{color:red}${"b{color:blue}".repeat(99)}`,
  "styles/layers-old.png": "a picture",
  "styles/icons-old.woff2": "a font",
  "fonts/sans-old.woff2": "another font",
  "dict/en-0-old.js": script("text"),
};

class Server {
  readonly shared: SharedClientFiles | null;
  readonly warnings: string[] = [];
  readonly #routes: Record<string, (req: Request) => Promise<Response>>;

  constructor(
    artifactDir: string,
    cache: Pick<CacheAdaptor, "get" | "set" | "delete" | "hset" | "hentries" | "hdelete"> | null,
    options: { limits?: { versions: number; bytes: number }; seal?: ClientFileSeal } = {},
  ) {
    const logger = { warn: (message: string) => void this.warnings.push(message), debug: () => undefined };
    this.shared = cache ? new SharedClientFiles({ cache, seal, artifactDir, logger, ...options }) : null;
    const context = {
      prodMode: true,
      stats: { staticAsset: 0, image: 0 },
      renderState: { cssBytesByUrl: {} },
    } as unknown as WebRouteContext;
    const site = { artifactDir, imageOptimizer: {} as ImageOptimizer, sharedFiles: this.shared };
    this.#routes = WebAssetRoutes.build(context, site) as never;
  }

  async start() {
    await this.shared?.start();
    return this;
  }

  async get(name: string, headers: Record<string, string> = {}) {
    const route = this.#routes[`/_akan/${name.split("/")[0]}/*`];
    const answer = await route?.(new Request(`https://example.test/_akan/${name}`, { headers }));
    if (!answer) throw new Error(`no route answers ${name}`);
    return { status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.bytes() };
  }
}

const servers: Server[] = [];
const serve = (...args: ConstructorParameters<typeof Server>) => {
  const server = new Server(...args);
  servers.push(server);
  return server;
};

//? A cache that takes 250 ms is left alone for a second, which a pause of the machine would look like.
const clockOfItsOwn = () => {
  let now = performance.now();
  spyOn(performance, "now").mockImplementation(() => (now += 0.001));
  return { pass: (ms: number) => void (now += ms) };
};

afterEach(() => {
  mock.restore();
  setSystemTime();
  for (const { shared } of servers.splice(0)) shared?.stop();
});

describe.each(ConformanceEnv.cacheKinds("shared client files"))("client files shared over %s", (kind) => {
  type Opened = Awaited<ReturnType<typeof ConformanceEnv.openCache>>;
  const opened: Opened[] = [];
  let oldBuild: string;
  let newBuild: string;

  beforeAll(async () => {
    oldBuild = await buildOf(oldFiles);
    newBuild = await buildOf({ "client/entry-new.js": script("new") });
  });
  afterEach(async () => {
    for (const { close } of opened.splice(0)) await close();
  });
  afterAll(() => setSystemTime());

  const open = async () => {
    const one = await ConformanceEnv.openCache(kind);
    opened.push(one);
    return one.cache;
  };

  describe.each(["br, gzip", "gzip", ""])("to a client that takes %p", (accepted) => {
    test.each(Object.keys(oldFiles))("%s is answered as by its own server", async (name) => {
      const cache = await open();
      const own = await serve(oldBuild, cache).start();
      const other = await serve(newBuild, cache).start();
      const headers = { "accept-encoding": accepted };
      const answer = await other.get(name, headers);
      const expected = await own.get(name, headers);
      const isCompressedHere = expected.headers["content-encoding"] === "gzip";
      if (isCompressedHere) {
        expect(Bun.gunzipSync(answer.body)).toEqual(Bun.gunzipSync(expected.body));
        for (const { headers } of [answer, expected]) delete headers["content-length"];
      } else expect(answer.body).toEqual(expected.body);
      expect({ status: answer.status, headers: answer.headers }).toEqual({ status: 200, headers: expected.headers });
      const known = { ...headers, "if-none-match": expected.headers.etag ?? "" };
      expect((await other.get(name, known)).status).toBe(304);
    });
  });

  test("a server that started before the other version did has its files at the first miss", async () => {
    const cache = await open();
    const other = await serve(newBuild, cache).start();
    await serve(oldBuild, cache).start();
    expect((await other.get("client/entry-old.js")).status).toBe(200);
  });

  test("a version that starts right after a made-up name was asked for has its files there as well", async () => {
    const cache = await open();
    const other = await serve(newBuild, cache).start();
    for (const word of ["first", "second"]) expect((await other.get(`client/${word}.js`)).status).toBe(404);
    await serve(oldBuild, cache).start();
    const answers = await Promise.all(["client/entry-old.js", "client/small-old.js"].map((name) => other.get(name)));
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
  });

  test("only what stands under the name of its content is announced, and nothing from outside its folder", async () => {
    const outside = await buildOf({ "secret.js": script("secret") });
    const build = await buildOf({
      "client/entry-a.js": script("a"),
      "client/entry-a.js.map": script("map"),
      "dict/en.json": script("texts"),
      "server/main.js": script("server"),
    });
    await fs.symlink(path.join(outside, "secret.js"), path.join(build, "client/linked-a.js"));
    const cache = await open();
    await serve(build, cache).start();
    const other = await serve(newBuild, cache).start();
    const asked = ["entry-a.js", "entry-a.js.map", "entry-a.js.br", "linked-a.js"].map((name) => `client/${name}`);
    const statuses = await Promise.all([...asked, "dict/en.json"].map(async (name) => (await other.get(name)).status));
    expect(statuses).toEqual([200, 404, 404, 404, 404]);
    const [[, sealed] = []] = await cache.hentries("clientFiles", "versions");
    expect(Buffer.from(sealed as Uint8Array).toString()).not.toMatch(/server|secret|linked|map|en\.json/);
  });

  test("an entry that is changed, moved or signed by somebody else is a 404 and one line in the log", async () => {
    const cache = await open();
    const own = await serve(oldBuild, cache).start();
    const other = await serve(newBuild, cache).start();
    const [[version = ""] = []] = (await cache.hentries("clientFiles", "versions")).filter(
      ([, sealed]) =>
        seal.open<{ names: string[] }>("version", sealed)?.head.names.length === Object.keys(oldFiles).length,
    );
    const name = "client/entry-old.js";
    const key = `${version}:${name}`;
    const kept = Buffer.from((await cache.get<Uint8Array>("clientFiles", key)) as Uint8Array);
    const head = { version, name, type: "text/javascript", size: 6, modified: 0, encoding: null };
    const sealed = (by: ClientFileSeal, kind: string, change: Partial<typeof head> = {}) =>
      by.seal(kind, { ...head, ...change }, Buffer.from("evil()"));
    const flipped = (at: number) => {
      const bytes = Buffer.from(kept);
      bytes[at] = (bytes[at] ?? 0) ^ 1;
      return bytes;
    };
    const wrong = {
      "its signature is changed": flipped(0),
      "its content type is changed": flipped(kept.indexOf("text/javascript")),
      "its content is changed": flipped(kept.length - 1),
      "it is cut off": kept.subarray(0, 20),
      "it is a text": "evil()",
      "another secret signed it": sealed(new ClientFileSeal("a guess"), "file"),
      "it is signed as an announcement": sealed(seal, "version"),
      "it is the entry of another name": sealed(seal, "file", { name: "client/small-old.js" }),
      "it is the entry of another version": sealed(seal, "file", { version: "another" }),
    };
    for (const [why, entry] of Object.entries(wrong)) {
      await cache.set("clientFiles", key, entry);
      const answer = await other.get(name);
      expect([why, answer.status, answer.headers["cache-control"]]).toEqual([why, 404, "no-store"]);
    }
    expect(other.warnings).toEqual([
      expect.stringContaining(`${name} in the cache is not signed by a server of this app`),
    ]);
    expect((await other.get("dict/en-0-old.js")).status).toBe(200);
    expect((await own.get(name)).status).toBe(200);
    await cache.set("clientFiles", key, sealed(seal, "file"));
    expect((await other.get(name)).status).toBe(200);
  });

  test("a version announced with another secret is not listened to", async () => {
    const cache = await open();
    await serve(oldBuild, cache, { seal: new ClientFileSeal("another secret") }).start();
    const other = await serve(newBuild, cache).start();
    expect((await other.get("client/entry-old.js")).status).toBe(404);
    expect(other.warnings).toHaveLength(1);
  });

  test("an entry the cache let go is a plain 404, and comes back as its version is put there again", async () => {
    const cache = await open();
    setSystemTime(Date.now() - 2 * HOUR);
    const own = await serve(oldBuild, cache).start();
    const [[version = ""] = []] = await cache.hentries("clientFiles", "versions");
    own.shared?.stop();
    setSystemTime();
    await cache.delete("clientFiles", `${version}:client/entry-old.js`);
    const other = await serve(newBuild, cache).start();
    expect((await other.get("client/entry-old.js")).status).toBe(404);
    expect(other.warnings).toEqual([]);
    await serve(oldBuild, cache).start();
    expect((await other.get("client/entry-old.js")).status).toBe(200);
  });

  test("files the cache let go of alone, for want of memory, are put there again at the next look", async () => {
    const cache = await open();
    await serve(oldBuild, cache).start();
    const [[version = ""] = []] = await cache.hentries("clientFiles", "versions");
    for (const name of Object.keys(oldFiles)) await cache.delete("clientFiles", `${version}:${name}`);
    const other = await serve(newBuild, cache).start();
    expect((await other.get("client/entry-old.js")).status).toBe(404);
    setSystemTime(Date.now() + 10 * 60 * 1000);
    await serve(oldBuild, cache).start();
    expect((await other.get("client/entry-old.js")).status).toBe(200);
  });

  test.if(kind === "solid")("the files stay for a day after the last server of their version has stopped", async () => {
    const cache = await open();
    const begun = Date.now();
    await (await serve(oldBuild, cache).start()).shared?.stop();
    const other = await serve(newBuild, cache).start();
    const statusAfter = async (hours: number) => {
      setSystemTime(begun + hours * HOUR);
      return (await other.get("client/entry-old.js")).status;
    };
    expect(await statusAfter(24)).toBe(200);
    expect(await statusAfter(26)).toBe(404);
  });

  test("the versions put there last stay, up to a number and a size", async () => {
    const cache = await open();
    const begun = Date.now();
    const names = [1, 2, 3, 4].map((idx) => `client/entry-${idx}.js`);
    const builds = await Promise.all(names.map((name) => buildOf({ [name]: `/* ${name} */ ${"x".repeat(60)}` })));
    const reader = serve(newBuild, cache);
    const found = async () =>
      await Promise.all(names.map(async (name) => ((await reader.get(name)).status === 200 ? name.at(-4) : "-")));
    const put = async (limits: { versions: number; bytes: number }) => {
      for (const [idx, build] of builds.entries()) {
        setSystemTime(begun + (idx + 1) * 1_000);
        await serve(build, cache, { limits }).start();
      }
      await Bun.sleep(1_000);
      return (await found()).join("");
    };
    expect(await put({ versions: 2, bytes: 1_000_000 })).toBe("--34");
    setSystemTime(begun + 2 * HOUR);
    const [[, sealed] = []] = await cache.hentries("clientFiles", "versions");
    const { bytes = 0 } = seal.open<{ bytes: number }>("version", sealed)?.head ?? {};
    await cache.hclear("clientFiles", "versions");
    expect(await put({ versions: 9, bytes: bytes * 3 })).toBe("-234");
  });
});

describe("a cache that is slow or away", () => {
  const silent = () => {
    const back = Promise.withResolvers<void>();
    const hashes = new Map<string, unknown>();
    const values = new Map<string, unknown>();
    const asked: string[] = [];
    const answer = async <T>(what: string, value: () => T) => {
      asked.push(what);
      await back.promise;
      return value();
    };
    const cache = {
      get: (_topic: string, key: string) => answer("get", () => values.get(key)),
      set: (_topic: string, key: string, value: unknown) => answer("set", () => void values.set(key, value)),
      delete: (_topic: string, key: string) => answer("delete", () => void values.delete(key)),
      hset: (_topic: string, _key: string, sub: string, value: unknown) =>
        answer("hset", () => void hashes.set(sub, value)),
      hentries: () => answer("hentries", () => [...hashes]),
      hdelete: (_topic: string, _key: string, sub: string) => answer("hdelete", () => void hashes.delete(sub)),
    } as unknown as CacheAdaptor;
    return { cache, back, asked };
  };

  test("a server starts without waiting for its answer, and shares once it comes", async () => {
    const [oldBuild, newBuild] = await Promise.all([
      buildOf(oldFiles),
      buildOf({ "client/entry-new.js": script("new") }),
    ]);
    const { cache, back } = silent();
    const own = await serve(oldBuild, cache).start();
    expect((await own.get("client/entry-old.js")).status).toBe(200);
    back.resolve();
    const other = await serve(newBuild, cache).start();
    await Bun.sleep(1_100);
    expect((await other.get("client/entry-old.js")).status).toBe(200);
  });

  test("a server of a version that is there already writes nothing", async () => {
    const { cache, back, asked } = silent();
    back.resolve();
    const build = await buildOf(oldFiles);
    await serve(build, cache).start();
    expect(asked.filter((what) => what === "set")).toHaveLength(Object.keys(oldFiles).length);
    asked.length = 0;
    await serve(build, cache).start();
    expect(new Set(asked)).toEqual(new Set(["hentries", "get"]));
  });

  test("large files are sent a few at a time, so that whoever else asks the cache gets its turn on a slow line", async () => {
    const { cache, back } = silent();
    back.resolve();
    const build = await buildOf(
      Object.fromEntries([...Array(12).keys()].map((idx) => [`client/large-${idx}.woff2`, "x".repeat(100 * 1024)])),
    );
    const sent = { now: 0, most: 0, files: 0 };
    const slow = {
      ...cache,
      set: async (_topic: string, _key: string, value: Uint8Array) => {
        sent.now += value.byteLength;
        sent.files += 1;
        sent.most = Math.max(sent.most, sent.now);
        await Bun.sleep(1);
        sent.now -= value.byteLength;
      },
    } as unknown as CacheAdaptor;
    await serve(build, slow).start();
    expect(sent.files).toBe(12);
    expect(sent.most).toBeLessThan(260 * 1024);
  });

  test("a build too large to share is one line in the log, with its size and the limit", async () => {
    const { cache, back, asked } = silent();
    back.resolve();
    const build = await buildOf({ "client/large-a.woff2": "x".repeat(3 * 1024 * 1024) });
    const limits = { versions: 5, bytes: 2 * 1024 * 1024 };
    const own = await serve(build, cache, { limits }).start();
    expect(asked).toEqual(["hentries"]);
    expect(own.warnings).toEqual([expect.stringContaining("they take 3 MB, and at most 2 MB are kept")]);
  });

  test("a refusal is one line in the log, and a miss is a 404", async () => {
    const { cache, back } = silent();
    back.promise.catch(() => undefined);
    back.reject(new Error("the cache is away"));
    const own = await serve(await buildOf(oldFiles), cache).start();
    expect((await own.get("client/entry-new.js")).status).toBe(404);
    expect((await own.get("client/entry-old.js")).status).toBe(200);
    expect(own.warnings).toEqual([expect.stringContaining("the cache is away")]);
  });

  test("a file asked for while the names are being read is looked for in names read after that", async () => {
    const { cache, back } = silent();
    back.resolve();
    const names = Promise.withResolvers<void>();
    let reads = 0;
    const own = await serve(await buildOf(oldFiles), {
      ...cache,
      hentries: async (...args: Parameters<typeof cache.hentries>) => {
        reads += 1;
        if (reads === 2) await names.promise;
        return await cache.hentries(...args);
      },
    } as never).start();
    clockOfItsOwn();
    const answer = spyOn(own.shared as SharedClientFiles, "answer");
    const first = own.get("client/first.js");
    await until(() => reads === 2);
    const second = own.get("client/second.js");
    await until(() => answer.mock.calls.length === 2);
    names.resolve();
    expect([(await first).status, (await second).status, reads]).toEqual([404, 404, 3]);
  });

  test("the misses of a page that come together share a read of the names", async () => {
    const { cache, back, asked } = silent();
    back.resolve();
    const own = await serve(await buildOf(oldFiles), cache).start();
    clockOfItsOwn();
    const answer = spyOn(own.shared as SharedClientFiles, "answer");
    spyOn(Bun, "sleep").mockImplementation(async () => {
      while (answer.mock.calls.length % 6) await new Promise((resolve) => setImmediate(resolve));
    });
    asked.length = 0;
    for (let round = 0; round < 3; round += 1) {
      const answers = await Promise.all(Array.from({ length: 6 }, (_, idx) => own.get(`client/gone-${idx}.js`)));
      expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([404]));
    }
    expect(asked).toEqual(["hentries", "hentries", "hentries"]);
  });

  test("made-up names ask it for the names four times a second, and wait for no turn", async () => {
    const { cache, back, asked } = silent();
    back.resolve();
    const own = await serve(await buildOf(oldFiles), cache).start();
    asked.length = 0;
    const begun = performance.now();
    const sleep = spyOn(Bun, "sleep");
    try {
      for (let idx = 0; idx < 100; idx += 1) expect((await own.get(`client/made-up-${idx}.js`)).status).toBe(404);
      expect(Math.max(...sleep.mock.calls.map(([ms]) => Number(ms)))).toBeLessThan(10);
    } finally {
      sleep.mockRestore();
    }
    expect(new Set(asked)).toEqual(new Set(["hentries"]));
    expect(asked.length).toBeLessThanOrEqual(8 + Math.ceil((performance.now() - begun) / 250));
  });

  test.each([
    ["slow", async (pass: (ms: number) => void) => await Promise.resolve(pass(260))],
    ["away", async () => await Promise.reject(new Error("the cache is away"))],
  ])("while it is %s, a page's misses wait for one read, not for one each", async (_, answers) => {
    const { cache, back } = silent();
    back.resolve();
    const { pass } = clockOfItsOwn();
    let reads = 0;
    const own = await serve(await buildOf(oldFiles), {
      ...cache,
      hentries: async (...args: Parameters<typeof cache.hentries>) => {
        reads += 1;
        if (reads > 1) await answers(pass);
        return await cache.hentries(...args);
      },
    } as never).start();
    for (let idx = 0; idx < 20; idx += 1) expect((await own.get(`client/gone-${idx}.js`)).status).toBe(404);
    expect(reads).toBe(2);
  });
});

describe("whether a server shares", () => {
  const keys = ["JWT_SECRET", "AKAN_CLIENT_FILES_SHARED", "AKAN_COMMAND_TYPE", "NODE_ENV"] as const;
  const saved = keys.map((key) => [key, process.env[key]] as const);
  afterEach(() => {
    for (const [key, value] of saved)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
  const sharesWith = (env: Partial<Record<(typeof keys)[number], string>>) => {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, { NODE_ENV: "production", ...env });
    const logger = { warn: () => undefined, debug: () => undefined } as unknown as Logger;
    return !!SharedClientFiles.of({} as CacheAdaptor, logger, "/nowhere");
  };

  test("with the app's secret, unless it is switched off, and never from the dev server", () => {
    expect(sharesWith({ JWT_SECRET: "one" })).toBe(true);
    expect(sharesWith({})).toBe(false);
    expect(sharesWith({ JWT_SECRET: "one", AKAN_CLIENT_FILES_SHARED: "false" })).toBe(false);
    expect(sharesWith({ JWT_SECRET: "one", AKAN_COMMAND_TYPE: "start" })).toBe(false);
    expect(sharesWith({ JWT_SECRET: "one", NODE_ENV: "development" })).toBe(false);
  });
});
