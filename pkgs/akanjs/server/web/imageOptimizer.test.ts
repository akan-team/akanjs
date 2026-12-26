import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readdir, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import type { AkanImageConfig } from "../imageConfig";
import { ImageOptimizer } from "./imageOptimizer";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const hex = (text: string) => Buffer.from(text.replace(/\s+/g, ""), "hex");
const gifFrame = "21f904010000 0000 2c00000000010001000000 020244010000";
const animatedGif = hex(`47494638396101000100 8000 00 000000 ffffff${gifFrame}${gifFrame}3b`);
const staticGif = hex(`47494638396101000100 8000 00 000000 ffffff${gifFrame}3b`);

const root = path.join(tmpdir(), `akan-image-optimizer-${process.pid}`);
let optimizer: ImageOptimizer;

const request = (url: string, width: number, accept: string) =>
  new Request(`http://local.akan/_akan/image?url=${encodeURIComponent(url)}&w=${width}&q=75`, { headers: { accept } });

const withUpstreamImage = async (
  run: (upstream: { url: string; port: number; hits: () => number }) => Promise<void>,
  respond?: (req: Request, port: number) => Response | undefined,
) => {
  const photo = await Bun.file(path.join(root, "public/photo.png")).bytes();
  let served = 0;
  const upstream = Bun.serve({
    port: 0,
    fetch: async (req, server) => {
      served += 1;
      await Bun.sleep(20);
      return respond?.(req, server.port ?? 0) ?? new Response(photo, { headers: { "content-type": "image/png" } });
    },
  });
  try {
    const port = upstream.port ?? 0;
    await run({ url: `http://localhost:${port}/photo.png`, port, hits: () => served });
  } finally {
    upstream.stop(true);
  }
};

const optimizerFor = (
  cacheDir: string,
  config?: Partial<AkanImageConfig>,
  prodMode = true,
  resolveHost?: (hostname: string) => Promise<{ address: string }[]>,
) =>
  new ImageOptimizer({
    publicDir: path.join(root, "public"),
    cacheDir: path.join(root, cacheDir),
    prodMode,
    config,
    resolveHost,
  });

const remotePatterns = [{ protocol: "http" as const, hostname: "localhost" }];
const loopbackOrigin = { remotePatterns, dangerouslyAllowLocalIP: true };

const publicAddress = "203.0.113.9";
//? Stands in for the network behind `publicAddress`: what is sent there reaches the local upstream.
const withPublicNetwork = async (run: (sent: { url: string; host: string | null }[]) => Promise<void>) => {
  const sent: { url: string; host: string | null }[] = [];
  const network = globalThis.fetch;
  const routed = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    sent.push({ url, host: new Headers(init?.headers).get("host") });
    if (url.includes("[2001:db8::9]")) throw new TypeError("no route to host");
    return await network(url.replace(publicAddress, "127.0.0.1"), init);
  };
  const spy = spyOn(globalThis, "fetch").mockImplementation(routed as typeof fetch);
  try {
    await run(sent);
  } finally {
    spy.mockRestore();
  }
};

const cacheEntries = async (cacheDir: string) => {
  const names = await readdir(path.join(root, cacheDir)).catch(() => [] as string[]);
  return await Promise.all(
    names.map(async (name) => ({ name, size: (await stat(path.join(root, cacheDir, name))).size })),
  );
};

describe("ImageOptimizer", () => {
  beforeAll(async () => {
    await Bun.write(path.join(root, "public/photo.png"), await new Bun.Image(onePixelPng).resize(64).png().bytes());
    await Bun.write(path.join(root, "public/loop.gif"), animatedGif);
    await Bun.write(path.join(root, "public/still.gif"), staticGif);
    await Bun.write(path.join(root, "public/logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    optimizer = optimizerFor("cache");
  });
  afterAll(async () => {
    await TestFolders.remove(root);
  });

  test("re-encodes a png to webp when the client accepts it", async () => {
    const res = await optimizer.handle(request("/photo.png", 32, "image/webp,image/*"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(res.headers.get("Vary")).toBe("Accept, Origin");
    expect(await new Bun.Image(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({
      width: 32,
      format: "webp",
    });
  });

  test("keeps the source format when the client accepts nothing better", async () => {
    const res = await optimizer.handle(request("/photo.png", 32, "text/html"));

    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(await new Bun.Image(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ width: 32 });
  });

  test("never enlarges past the source", async () => {
    const res = await optimizer.handle(request("/photo.png", 256, "image/webp"));
    const meta = await new Bun.Image(Buffer.from(await res.arrayBuffer())).metadata();

    expect(meta.width).toBe(64);
  });

  test("passes an animated gif through untouched", async () => {
    const res = await optimizer.handle(request("/loop.gif", 32, "image/webp,image/*"));

    expect(res.headers.get("Content-Type")).toBe("image/gif");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(animatedGif);
  });

  test("serves a static gif as gif when the client accepts nothing better", async () => {
    const res = await optimizer.handle(request("/still.gif", 32, "text/html"));

    expect(res.headers.get("Content-Type")).toBe("image/gif");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(staticGif);
  });

  test("re-encodes a static gif to webp when the client accepts it", async () => {
    const res = await optimizer.handle(request("/still.gif", 32, "image/webp"));

    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(await new Bun.Image(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ format: "webp" });
  });

  test("refuses svg unless the app opted in", async () => {
    const res = await optimizer.handle(request("/logo.svg", 32, "image/webp"));

    expect(res.status).toBe(400);
  });

  test("every image response carries nosniff, a sandboxing policy and a download name", async () => {
    const optimized = await optimizer.handle(request("/photo.png", 48, "image/webp"));
    const cached = await optimizer.handle(request("/photo.png", 48, "image/webp"));
    const passthrough = await optimizer.handle(request("/loop.gif", 48, "image/webp"));
    const revalidate = request("/photo.png", 48, "image/webp");
    revalidate.headers.set("if-none-match", cached.headers.get("ETag") ?? "");
    const notModified = await optimizer.handle(revalidate);
    const refused = await optimizer.handle(request("/logo.svg", 48, "image/webp"));
    const missing = await optimizer.handle(request("/missing.png", 48, "image/webp"));
    const malformed = await optimizer.handle(new Request("http://local.akan/_akan/image"));

    expect([optimized, cached, passthrough, notModified, refused, missing, malformed].map((res) => res.status)).toEqual(
      [200, 200, 200, 304, 400, 404, 400],
    );
    for (const res of [optimized, cached, passthrough, notModified, refused, missing, malformed]) {
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Content-Security-Policy")).toBe("script-src 'none'; frame-src 'none'; sandbox;");
    }
    expect(optimized.headers.get("Content-Disposition")).toBe('attachment; filename="photo.webp"');
    expect(cached.headers.get("Content-Disposition")).toBe('attachment; filename="photo.webp"');
    expect(notModified.headers.get("Content-Disposition")).toBe('attachment; filename="photo.webp"');
    expect(passthrough.headers.get("Content-Disposition")).toBe('attachment; filename="loop.gif"');
  });

  test("an svg the app allowed is served as it is, under a sandboxing policy", async () => {
    const svg = optimizerFor("cache-svg", { dangerouslyAllowSVG: true });
    const res = await svg.handle(request("/logo.svg", 48, "image/webp"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("script-src 'none'; frame-src 'none'; sandbox;");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="logo.svg"');
    expect(await res.text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  });

  test("names the download after the source file, in plain ASCII", async () => {
    await Bun.write(
      path.join(root, "public/my photo.png"),
      await Bun.file(path.join(root, "public/photo.png")).bytes(),
    );
    const res = await optimizer.handle(request("/my photo.png", 48, "image/webp"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="my_photo.webp"');
  });

  test("reads a local source once for all its cached answers, and again once the file is another one", async () => {
    const source = path.join(root, "public/read-once.png");
    const [first, second] = await Promise.all(
      [40, 41].map(async (size) => await new Bun.Image(onePixelPng).resize(size).png().bytes()),
    );
    const padded = (bytes: Uint8Array) => Buffer.concat([bytes, Buffer.alloc(4_096 - bytes.byteLength)]);
    await Bun.write(source, padded(first));
    const { file } = Bun;
    const reads: string[] = [];
    const spy = spyOn(Bun, "file").mockImplementation(((target: string) => {
      const opened = file(target);
      const read = opened.arrayBuffer.bind(opened);
      opened.arrayBuffer = () => {
        reads.push(target);
        return read();
      };
      return opened;
    }) as typeof Bun.file);
    try {
      const local = optimizerFor("cache-read-once");
      const widthOf = async () => {
        const res = await local.handle(request("/read-once.png", 64, "image/webp"));
        return (await new Bun.Image(Buffer.from(await res.arrayBuffer())).metadata()).width;
      };
      expect([await widthOf(), await widthOf(), await widthOf()]).toEqual([40, 40, 40]);
      expect(reads.filter((target) => target === source)).toHaveLength(1);

      const { atime, mtime } = await stat(source);
      await Bun.write(source, padded(second));
      await utimes(source, atime, mtime);
      expect([await widthOf(), await widthOf()]).toEqual([41, 41]);
      expect(reads.filter((target) => target === source)).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });

  test("encodes a source it knows again when the cached answer is gone", async () => {
    const local = optimizerFor("cache-emptied");
    const first = await local.handle(request("/photo.png", 32, "image/webp"));
    await rm(path.join(root, "cache-emptied"), { recursive: true });
    const again = await local.handle(request("/photo.png", 32, "image/webp"));

    expect(again.headers.get("Content-Type")).toBe("image/webp");
    expect(again.headers.get("ETag")).toBe(first.headers.get("ETag"));
    expect(await cacheEntries("cache-emptied")).toHaveLength(1);
  });

  test("answers 304 for a matching if-none-match", async () => {
    const first = await optimizer.handle(request("/photo.png", 32, "image/webp"));
    const etag = first.headers.get("ETag") ?? "";
    const req = request("/photo.png", 32, "image/webp");
    req.headers.set("if-none-match", etag);

    expect((await optimizer.handle(req)).status).toBe(304);
  });

  test("downgrades an avif-only config to webp where no OS codec exists", async () => {
    // Linux containers run the `bun` backend (no AV1 encoder); forcing it covers the downgrade on macOS too.
    const backend = Bun.Image.backend;
    Bun.Image.backend = "bun";
    try {
      const avifOnly = optimizerFor("cache-avif", { formats: ["image/avif"] });
      const res = await avifOnly.handle(request("/photo.png", 32, "image/avif,image/webp,image/*"));

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/webp");
    } finally {
      Bun.Image.backend = backend;
    }
  });

  test("collapses concurrent requests for one image into a single fetch and encode", async () => {
    await withUpstreamImage(async ({ url, hits }) => {
      const remote = optimizerFor("cache-remote", loopbackOrigin);
      const all = await Promise.all(Array.from({ length: 8 }, () => remote.handle(request(url, 32, "image/webp"))));

      expect(all.map((res) => res.status)).toEqual(Array(8).fill(200));
      expect(new Set(all.map((res) => res.headers.get("ETag"))).size).toBe(1);
      expect(hits()).toBe(1);
    });
  });

  test("serves a warm remote image without touching the origin", async () => {
    await withUpstreamImage(async ({ url, hits }) => {
      const remote = optimizerFor("cache-warm-remote", loopbackOrigin);
      const etags: (string | null)[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await remote.handle(request(url, 32, "image/webp"));
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("image/webp");
        etags.push(res.headers.get("ETag"));
      }

      expect(hits()).toBe(1);
      expect(new Set(etags).size).toBe(1);
    });
  });

  test("refetches a remote image once its ttl has run out", async () => {
    await withUpstreamImage(async ({ url, hits }) => {
      const remote = optimizerFor("cache-expiring-remote", { ...loopbackOrigin, minimumCacheTTL: 0 });
      for (let i = 0; i < 3; i += 1) expect((await remote.handle(request(url, 32, "image/webp"))).status).toBe(200);

      expect(hits()).toBe(3);
    });
  });

  test("refetches a remote image every time under akan start", async () => {
    await withUpstreamImage(async ({ url, hits }) => {
      const dev = optimizerFor("cache-dev-remote", loopbackOrigin, false);
      for (let i = 0; i < 3; i += 1) expect((await dev.handle(request(url, 32, "image/webp"))).status).toBe(200);

      expect(hits()).toBe(3);
    });
  });

  test("serves every request when image work is capped to one at a time", async () => {
    const capped = optimizerFor("cache-capped", { maxConcurrency: 1 });
    const widths = [32, 48, 64, 96, 128, 256, 384];
    const all = await Promise.all(widths.map((width) => capped.handle(request("/photo.png", width, "image/webp"))));

    expect(all.map((res) => res.status)).toEqual(widths.map(() => 200));
    expect(new Set(all.map((res) => res.headers.get("Content-Type")))).toEqual(new Set(["image/webp"]));
  });

  test("keys a local image by its path, unless a pattern names the query", async () => {
    const local = optimizerFor("cache-query");
    for (const version of ["a", "b", "c"]) {
      expect((await local.handle(request(`/photo.png?v=${version}`, 32, "image/webp"))).status).toBe(200);
    }
    expect(await cacheEntries("cache-query")).toHaveLength(1);

    const versioned = optimizerFor("cache-query-named", {
      localPatterns: [
        { pathname: "/photo.png", search: "?v=a" },
        { pathname: "/photo.png", search: "?v=b" },
      ],
    });
    for (const version of ["a", "b"]) {
      expect((await versioned.handle(request(`/photo.png?v=${version}`, 32, "image/webp"))).status).toBe(200);
    }
    expect(await cacheEntries("cache-query-named")).toHaveLength(2);
  });

  test("keeps the disk cache under its size by dropping the oldest entries", async () => {
    const probe = optimizerFor("cache-size-probe");
    await probe.handle(request("/photo.png", 32, "image/webp"));
    const [entry] = await cacheEntries("cache-size-probe");
    const ceiling = (entry?.size ?? 0) * 3;

    const bounded = optimizerFor("cache-bounded", { maxCacheBytes: ceiling });
    const widths = [32, 48, 64, 96, 128, 256];
    for (const width of widths) {
      expect((await bounded.handle(request("/photo.png", width, "image/webp"))).status).toBe(200);
      await Bun.sleep(5);
    }
    const left = await cacheEntries("cache-bounded");
    expect(left.reduce((total, file) => total + file.size, 0)).toBeLessThanOrEqual(ceiling);
    expect(left.length).toBeGreaterThan(0);
    expect(left.length).toBeLessThan(widths.length);

    const first = await bounded.handle(request("/photo.png", 32, "image/webp"));
    expect(first.status).toBe(200);
    expect(first.headers.get("Content-Type")).toBe("image/webp");
  });

  test("serves what another instance on the same folder encoded", async () => {
    await optimizerFor("cache-shared").handle(request("/photo.png", 32, "image/webp"));
    // One pixel of input budget: an instance that had to encode would fall back to the png.
    const second = optimizerFor("cache-shared", { maxInputPixels: 1 });
    const res = await second.handle(request("/photo.png", 32, "image/webp"));

    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(await new Bun.Image(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ width: 32 });
    const names = (await cacheEntries("cache-shared")).map((entry) => entry.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toEndWith(".v2.webp");
  });

  test("keys a local image by its content, not its modification time", async () => {
    await optimizerFor("cache-content").handle(request("/photo.png", 32, "image/webp"));
    await utimes(path.join(root, "public/photo.png"), new Date(0), new Date(0));
    await optimizerFor("cache-content").handle(request("/photo.png", 32, "image/webp"));

    expect(await cacheEntries("cache-content")).toHaveLength(1);
  });

  test("encodes a truncated or removed entry again", async () => {
    const shared = optimizerFor("cache-damaged");
    const fresh = await (await shared.handle(request("/photo.png", 32, "image/webp"))).bytes();
    const [entry] = await cacheEntries("cache-damaged");
    const file = path.join(root, "cache-damaged", entry?.name ?? "");

    for (const damage of [
      async () => await Bun.write(file, (await Bun.file(file).bytes()).slice(0, -5)),
      async () => await Bun.write(file, ""),
      async () => await rm(file),
    ]) {
      await damage();
      const res = await optimizerFor("cache-damaged").handle(request("/photo.png", 32, "image/webp"));
      expect(await res.bytes()).toEqual(fresh);
      expect((await cacheEntries("cache-damaged")).map(({ size }) => size)).toEqual([entry?.size ?? 0]);
    }
  });

  test("answers when the cache folder cannot be written", async () => {
    await Bun.write(path.join(root, "cache-blocked"), "not a folder");
    const res = await optimizerFor("cache-blocked").handle(request("/photo.png", 32, "image/webp"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
  });

  test("answers 503 with retry-after once the encode queue is full", async () => {
    await Bun.write(
      path.join(root, "public/large.png"),
      await new Bun.Image(onePixelPng).resize(2048, 2048).png().bytes(),
    );
    const queued = optimizerFor("cache-queue", { maxConcurrency: 1, maxQueue: 1 });
    const widths = [640, 750, 828, 1080, 1200, 1920];
    const all = await Promise.all(widths.map((width) => queued.handle(request("/large.png", width, "image/webp"))));
    const busy = all.filter((res) => res.status === 503);

    expect(all.filter((res) => res.status === 200).length).toBeGreaterThanOrEqual(2);
    expect(busy.length).toBeGreaterThan(0);
    expect(all.every((res) => res.status === 200 || res.status === 503)).toBe(true);
    expect(busy.every((res) => res.headers.get("retry-after") === "1")).toBe(true);

    const unbounded = optimizerFor("cache-queue-off", { maxConcurrency: 1, maxQueue: 0 });
    const served = await Promise.all(
      widths.map((width) => unbounded.handle(request("/large.png", width, "image/webp"))),
    );
    expect(served.map((res) => res.status)).toEqual(widths.map(() => 200));
  });

  test("serves a source over the pixel cap as it is, without decoding it", async () => {
    const capped = optimizerFor("cache-pixels", { maxInputPixels: 64 * 64 - 1 });
    const res = await capped.handle(request("/photo.png", 32, "image/webp"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(
      Buffer.from(await Bun.file(path.join(root, "public/photo.png")).bytes()),
    );
    expect(await cacheEntries("cache-pixels")).toHaveLength(0);
  });

  test("refuses a remote host that resolves to a loopback or private address", async () => {
    await withUpstreamImage(async ({ url, port, hits }) => {
      const remote = optimizerFor("cache-private", {
        remotePatterns: [...remotePatterns, { protocol: "http", hostname: "127.0.0.1" }],
      });
      const refused = await remote.handle(request(url, 32, "image/webp"));
      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain("images.dangerouslyAllowLocalIP");
      expect((await remote.handle(request(`http://127.0.0.1:${port}/photo.png`, 32, "image/webp"))).status).toBe(400);

      const parked = optimizerFor("cache-parked", { remotePatterns }, true, async () => [
        { address: "203.0.113.9" },
        { address: "10.0.0.7" },
      ]);
      expect((await parked.handle(request(url, 32, "image/webp"))).status).toBe(400);

      const unresolved = optimizerFor("cache-unresolved", { remotePatterns }, true, async () => {
        throw new Error("ENOTFOUND");
      });
      expect((await unresolved.handle(request(url, 32, "image/webp"))).status).toBe(502);
      expect(hits()).toBe(0);
    });
  });

  test("connects to the address it checked, not to whatever the name answers next", async () => {
    await withUpstreamImage(async ({ url, port }) => {
      const remote = optimizerFor("cache-pinned", { remotePatterns }, true, async () => [
        { address: "2001:db8::9" },
        { address: publicAddress },
      ]);
      await withPublicNetwork(async (sent) => {
        expect((await remote.handle(request(url, 32, "image/webp"))).status).toBe(200);
        expect(sent).toEqual([{ url: `http://${publicAddress}:${port}/photo.png`, host: `localhost:${port}` }]);
      });
    });
  });

  test("checks the address again on every redirect hop", async () => {
    await withUpstreamImage(
      async ({ url, hits }) => {
        const remote = optimizerFor(
          "cache-redirect",
          { remotePatterns: [...remotePatterns, { protocol: "http", hostname: "127.0.0.1" }] },
          true,
          async () => [{ address: publicAddress }],
        );
        await withPublicNetwork(async () => {
          expect((await remote.handle(request(url, 32, "image/webp"))).status).toBe(400);
        });
        expect(hits()).toBe(1);
      },
      (req, port) =>
        new URL(req.url).pathname === "/photo.png"
          ? Response.redirect(`http://127.0.0.1:${port}/moved.png`, 302)
          : undefined,
    );
  });

  test("answers 502 for a remote error rather than its own status", async () => {
    await withUpstreamImage(
      async ({ url }) => {
        const remote = optimizerFor("cache-remote-error", loopbackOrigin);
        const res = await remote.handle(request(url, 32, "image/webp"));

        expect(res.status).toBe(502);
      },
      () => new Response("no", { status: 401 }),
    );
  });
});
