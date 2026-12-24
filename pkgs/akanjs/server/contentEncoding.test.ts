import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { brotliDecompressSync, constants, gunzipSync } from "node:zlib";
import { JsonAnswer } from "../signal/jsonAnswer";
import { TestFolders } from "../test/testFolders";
import {
  acceptedEncodings,
  compressResponse,
  compressStreamResponse,
  encodeBody,
  encodedBodyResponse,
  encodedFileResponse,
  isCompressibleContentType,
  matchesIfNoneMatch,
  resolveEncodedSidecar,
} from "./contentEncoding";

const body = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ id: i, title: "repeated title" })) });
const json = (payload = body) => Response.json(JSON.parse(payload) as unknown);
const req = (acceptEncoding?: string) =>
  new Request("http://localhost/api/x", acceptEncoding ? { headers: { "accept-encoding": acceptEncoding } } : {});

const jsonHead = `[${Array.from({ length: 100 }, (_, i) => JSON.stringify({ id: i, title: "first rows" })).join(",")}`;
const jsonTail = `,${Array.from({ length: 100 }, (_, i) => JSON.stringify({ id: i, title: "last rows" })).join(",")}]`;
const jsonStream = () => {
  let finish: () => void = () => undefined;
  const stream = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      controller.enqueue(new TextEncoder().encode(jsonHead));
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      controller.enqueue(new TextEncoder().encode(jsonTail));
      controller.close();
    },
  });
  const response = new Response(stream, { headers: { "Content-Type": "application/json" } });
  return { response, finish: () => finish() };
};

// Waits on the producer's open stream: a compressor that held the body back would time the test out here.
const readUntil = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decode: (bytes: Buffer) => string,
  expected: string,
) => {
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("stream ended before the head decoded");
    chunks.push(value);
    if (decode(Buffer.concat(chunks)) === expected) return chunks;
  }
};

const { dir } = TestFolders.make("asset-encoding");
const assetPath = path.join(dir, "root.css");
fs.writeFileSync(assetPath, "body{color:red}");
fs.writeFileSync(`${assetPath}.gz`, "gzip-bytes");
fs.writeFileSync(`${assetPath}.br`, "brotli-bytes");

const bareAssetPath = path.join(dir, "bare.css");
fs.writeFileSync(bareAssetPath, "body{color:blue}");

const wasmPath = path.join(dir, "kernel.wasm");
fs.writeFileSync(wasmPath, "wasm-bytes");
fs.writeFileSync(`${wasmPath}.br`, "brotli-bytes");

const gzipOnlyPath = path.join(dir, "gzipOnly.css");
fs.writeFileSync(gzipOnlyPath, "body{color:green}");
fs.writeFileSync(`${gzipOnlyPath}.gz`, "gzip-bytes");

const blobPath = path.join(dir, "rows.json");
const blob = JSON.stringify(Array.from({ length: 20_000 }, (_, i) => ({ id: i, title: "repeated title" })));
fs.writeFileSync(blobPath, blob);

const resolve = (acceptEncoding: string, filePath = assetPath, contentType = "text/css; charset=utf-8") =>
  resolveEncodedSidecar(
    new Request("https://x.test/root.css", { headers: { "accept-encoding": acceptEncoding } }),
    filePath,
    contentType,
  );

afterEach(() => {
  process.env.AKAN_HTTP_COMPRESS = undefined;
});

describe("acceptedEncodings", () => {
  test("takes what a client names, and lets a coding named with q=0 override `*`", () => {
    expect(acceptedEncodings("gzip, deflate, br, zstd")).toEqual(["br", "gzip"]);
    expect(acceptedEncodings("BR;Q=0.5")).toEqual(["br"]);
    expect(acceptedEncodings("*")).toEqual(["br", "gzip"]);
    expect(acceptedEncodings("*, br;q=0")).toEqual(["gzip"]);
    expect(acceptedEncodings("*, gzip;q=0, br;q=0")).toEqual([]);
    expect(acceptedEncodings("*;q=0, gzip")).toEqual(["gzip"]);
    expect(acceptedEncodings("identity")).toEqual([]);
    expect(acceptedEncodings("")).toEqual([]);
  });
});

describe("matchesIfNoneMatch", () => {
  test("compares weakly, so a validator a compressed answer weakened still matches", () => {
    expect(matchesIfNoneMatch('W/"abc"', '"abc"')).toBe(true);
    expect(matchesIfNoneMatch('"x", W/"abc"', 'W/"abc"')).toBe(true);
    expect(matchesIfNoneMatch("*", '"abc"')).toBe(true);
    expect(matchesIfNoneMatch('"abd"', '"abc"')).toBe(false);
    expect(matchesIfNoneMatch(null, '"abc"')).toBe(false);
  });
});

describe("encodedFileResponse", () => {
  test("varies a compressible file on Accept-Encoding even when it goes out plain", async () => {
    const plain = await encodedFileResponse(req("identity"), bareAssetPath, "text/css", new Headers());
    const encoded = await encodedFileResponse(req("br"), assetPath, "text/css", new Headers({ Vary: "Accept" }));
    const font = await encodedFileResponse(req("br"), bareAssetPath, "font/woff2", new Headers());

    expect(plain.headers.get("Content-Encoding")).toBeNull();
    expect(plain.headers.get("Vary")).toBe("Accept-Encoding");
    expect(encoded.headers.get("Content-Encoding")).toBe("br");
    expect(encoded.headers.get("Vary")).toBe("Accept, Accept-Encoding");
    expect(font.headers.get("Vary")).toBeNull();
  });

  test("gives a file without a sidecar its length, so a large one is not compressed on every request", async () => {
    const largePath = path.join(dir, "large.json");
    fs.writeFileSync(largePath, JSON.stringify({ rows: "x".repeat(4 * 1024 * 1024) }));
    const jsonHeaders = () => new Headers({ "Content-Type": "application/json" });

    const small = await encodedFileResponse(req("br"), bareAssetPath, "text/css", new Headers());
    expect(small.headers.get("Content-Length")).toBe(String(fs.statSync(bareAssetPath).size));

    const large = await encodedFileResponse(req("br"), largePath, "application/json", jsonHeaders());
    expect(compressStreamResponse(req("br"), large)).toBe(large);
    expect(large.headers.get("Content-Length")).toBe(String(fs.statSync(largePath).size));

    const page = await encodedFileResponse(req("br"), blobPath, "application/json", jsonHeaders());
    const whole = await compressResponse(req("br"), page);
    const compressed = Buffer.from(await whole.arrayBuffer());
    expect(whole.headers.get("Content-Encoding")).toBe("br");
    expect(whole.headers.get("Content-Length")).toBe(String(compressed.byteLength));
    expect(brotliDecompressSync(compressed).toString()).toBe(blob);
  });
});

describe("compressResponse", () => {
  test("prefers brotli and reports it, leaving the decoded body unchanged", async () => {
    const original = await json().text();
    const response = await compressResponse(req("gzip, deflate, br"), json());

    expect(response.headers.get("Content-Encoding")).toBe("br");
    expect(response.headers.get("Vary")).toContain("Accept-Encoding");
    const compressed = Buffer.from(await response.arrayBuffer());
    expect(compressed.byteLength).toBeLessThan(Buffer.byteLength(original) / 4);
    expect(brotliDecompressSync(compressed).toString()).toBe(original);
    expect(response.headers.get("Content-Length")).toBe(String(compressed.byteLength));
  });

  test("falls back to gzip when brotli is not advertised", async () => {
    const original = await json().text();
    const response = await compressResponse(req("gzip, deflate"), json());

    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await response.arrayBuffer())).toString()).toBe(original);
  });

  test("leaves the body alone when nothing is accepted, or the encoding is refused with q=0", async () => {
    expect((await compressResponse(req(), json())).headers.get("Content-Encoding")).toBeNull();
    expect((await compressResponse(req("identity"), json())).headers.get("Content-Encoding")).toBeNull();
    expect((await compressResponse(req("br;q=0, gzip;q=0"), json())).headers.get("Content-Encoding")).toBeNull();
  });

  test("varies a compressible answer on Accept-Encoding even when it goes out plain", async () => {
    const png = new Response(body, { headers: { "Content-Type": "image/png" } });

    for (const acceptEncoding of [undefined, "identity", "br;q=0, gzip;q=0"])
      expect((await compressResponse(req(acceptEncoding), json())).headers.get("Vary")).toBe("Accept-Encoding");
    expect((await compressResponse(req("br"), png)).headers.get("Vary")).toBeNull();
  });

  test("skips a body too small to pay for its own framing", async () => {
    const small = Response.json({ ok: true });
    const response = await compressResponse(req("br"), small);

    expect(response.headers.get("Content-Encoding")).toBeNull();
    expect(await response.json()).toEqual({ ok: true });
  });

  test("skips a body that is already encoded, and one whose type is not compressible", async () => {
    const encoded = new Response(body, {
      headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
    });
    const png = new Response(body, { headers: { "Content-Type": "image/png" } });

    expect((await compressResponse(req("br"), encoded)).headers.get("Content-Encoding")).toBe("gzip");
    expect((await compressResponse(req("br"), png)).headers.get("Content-Encoding")).toBeNull();
  });

  test("is switched off wholesale by AKAN_HTTP_COMPRESS", async () => {
    process.env.AKAN_HTTP_COMPRESS = "false";

    expect((await compressResponse(req("br"), json())).headers.get("Content-Encoding")).toBeNull();
  });

  test("leaves a Range request, and a partial, failed or redirecting answer, as they are", async () => {
    const ranged = json();
    const rangeReq = new Request("http://localhost/api/x", {
      headers: { "accept-encoding": "br", range: "bytes=0-9" },
    });
    const partial = new Response(body, {
      status: 206,
      headers: { "Content-Type": "application/json", "Content-Range": `bytes 0-${body.length - 1}/${body.length * 2}` },
    });
    const failed = new Response(body, { status: 500, headers: { "Content-Type": "application/json" } });
    const moved = new Response(body, { status: 302, headers: { "Content-Type": "text/html", Location: "/next" } });

    for (const [request, response] of [
      [rangeReq, ranged],
      [req("br"), partial],
      [req("br"), failed],
      [req("br"), moved],
    ] as const)
      expect(await compressResponse(request, response)).toBe(response);
  });

  test("sends a body declared past 4 MiB as it is, without reading it", async () => {
    const large = new Response(body, {
      headers: { "Content-Type": "application/json", "Content-Length": String(4 * 1024 * 1024 + 1) },
    });

    expect(await compressResponse(req("br"), large)).toBe(large);
    expect(large.bodyUsed).toBe(false);
  });

  test("sends a handler-built body past 4 MiB as it is, though it declares no length", async () => {
    const large = Response.json({ rows: "x".repeat(4 * 1024 * 1024 + 1) });
    const res = await compressResponse(req("br"), large);

    expect(res.headers.get("Content-Encoding")).toBeNull();
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(4 * 1024 * 1024);
  });

  test("sends a body still being written as it streams, without waiting for its end", async () => {
    const stream = jsonStream();
    const response = await compressResponse(req("br"), stream.response);

    expect(response.headers.get("Content-Encoding")).toBe("br");
    expect(response.headers.get("Content-Length")).toBeNull();
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decode = (bytes: Buffer) =>
      brotliDecompressSync(bytes, { finishFlush: constants.BROTLI_OPERATION_FLUSH }).toString();
    const chunks = await readUntil(reader, decode, jsonHead);
    stream.finish();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(brotliDecompressSync(Buffer.concat(chunks)).toString()).toBe(jsonHead + jsonTail);
  });

  test("compresses a stream written at once whole, with its length", async () => {
    const written = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode(body.slice(0, 100)));
        controller.enqueue(new TextEncoder().encode(body.slice(100)));
        controller.close();
      },
    });
    const response = await compressResponse(
      req("br"),
      new Response(written, { headers: { "Content-Type": "application/json" } }),
    );

    const compressed = Buffer.from(await response.arrayBuffer());
    expect(response.headers.get("Content-Encoding")).toBe("br");
    expect(response.headers.get("Content-Length")).toBe(String(compressed.byteLength));
    expect(brotliDecompressSync(compressed).toString()).toBe(body);
  });

  test("holds no more than 4 MiB of a stream that never waits, and sends it as it is", async () => {
    const mib = new Uint8Array(1024 * 1024).fill(32);
    let finish: () => void = () => undefined;
    const endless = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        for (let i = 0; i < 5; i++) controller.enqueue(mib);
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        controller.close();
      },
    });
    const response = await compressResponse(
      req("br"),
      new Response(endless, { headers: { "Content-Type": "application/json" } }),
    );

    expect(response.headers.get("Content-Encoding")).toBeNull();
    finish();
    expect((await response.arrayBuffer()).byteLength).toBe(5 * mib.byteLength);
  });

  test("carries the status and the headers the handler set", async () => {
    const created = new Response(body, {
      status: 201,
      statusText: "Created",
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
    const response = await compressResponse(req("br"), created);

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toBe("application/json");
  });
});

describe("compressResponse of a JsonAnswer", () => {
  const rows = Array.from({ length: 200 }, (_, idx) => ({ id: idx, name: "행" }));
  const asking = (encoding = "br") => new Request("http://localhost/", { headers: { "accept-encoding": encoding } });

  test("sends a small answer as it was built, without reading it back", async () => {
    const answer = JsonAnswer.of({ ok: true });
    expect(await compressResponse(asking(), answer)).toBe(answer);
    expect(answer.headers.get("Vary")).toBe("Accept-Encoding");
    expect(answer.bodyUsed).toBe(false);
  });

  test("compresses a large one whole, and leaves it alone for a caller who takes no encoding", async () => {
    const response = await compressResponse(asking(), JsonAnswer.of(rows));
    const bytes = await response.bytes();
    expect(response.headers.get("Content-Encoding")).toBe("br");
    expect(response.headers.get("Content-Length")).toBe(String(bytes.byteLength));
    expect(JSON.parse(brotliDecompressSync(bytes).toString())).toEqual(rows);

    const plain = JsonAnswer.of(rows);
    expect(await compressResponse(asking("identity"), plain)).toBe(plain);
  });

  test("goes by the body a wrapper put in its place, not by the text it was made from", async () => {
    const replaced = new Response(JSON.stringify(rows), JsonAnswer.of({ ok: true }));
    const response = await compressResponse(asking(), replaced);
    expect(JSON.parse(brotliDecompressSync(await response.bytes()).toString())).toEqual(rows);
  });
});

describe("compressResponse behind Bun.serve", () => {
  const serve = () =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      routes: {
        "/blob": (request) =>
          compressResponse(
            request,
            new Response(Bun.file(blobPath).stream(), { headers: { "x-content-type-options": "nosniff" } }),
          ),
        "/typed": (request) => compressResponse(request, new Response(Bun.file(blobPath))),
        "/api": (request) => compressResponse(request, json()),
      },
    });

  test("a file body goes out whole, typed by its name, and a Range of it as Bun's own 206", async () => {
    const server = serve();
    try {
      const whole = await fetch(`http://127.0.0.1:${server.port}/blob`, { headers: { "accept-encoding": "br" } });
      expect(whole.headers.get("content-encoding")).toBeNull();
      expect(whole.headers.get("content-type")).toBe("application/json;charset=utf-8");
      expect(whole.headers.get("content-length")).toBe(String(blob.length));
      expect(await whole.text()).toBe(blob);

      for (const route of ["/blob", "/typed"]) {
        const ranged = await fetch(`http://127.0.0.1:${server.port}${route}`, {
          headers: { "accept-encoding": "br", range: "bytes=10-19" },
        });
        expect(ranged.status).toBe(206);
        expect(ranged.headers.get("content-range")).toBe(`bytes 10-19/${blob.length}`);
        expect(await ranged.text()).toBe(blob.slice(10, 20));
      }
    } finally {
      server.stop(true);
    }
  });

  test("a streamed API answer reaches the client compressed before it ends", async () => {
    const stream = jsonStream();
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => compressResponse(request, stream.response),
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`, { headers: { "accept-encoding": "gzip" } });
      expect(res.headers.get("content-encoding")).toBe("gzip");
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const chunks = await readUntil(reader, (bytes) => bytes.toString(), jsonHead);
      stream.finish();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      expect(Buffer.concat(chunks).toString()).toBe(jsonHead + jsonTail);
    } finally {
      server.stop(true);
    }
  });

  test("an API answer is still compressed", async () => {
    const server = serve();
    try {
      const api = await fetch(`http://127.0.0.1:${server.port}/api`, { headers: { "accept-encoding": "br" } });
      expect(api.headers.get("content-encoding")).toBe("br");
      expect(await api.text()).toBe(await json().text());
    } finally {
      server.stop(true);
    }
  });
});

const shell = `<!doctype html><html><body>${'<div class="jelly-glass">shell</div>'.repeat(200)}`;
const tail = `${"<p>streamed boundary</p>".repeat(200)}</body></html>`;

interface HtmlRender {
  response: Response;
  finish: () => void;
  cancelled: Promise<unknown>;
}
const htmlRender = (headers: Record<string, string> = {}): HtmlRender => {
  let finish: () => void = () => undefined;
  let onCancel: (reason: unknown) => void = () => undefined;
  const cancelled = new Promise<unknown>((resolve) => {
    onCancel = resolve;
  });
  const body = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      controller.enqueue(new TextEncoder().encode(shell));
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      controller.enqueue(new TextEncoder().encode(tail));
      controller.close();
    },
    cancel: (reason) => onCancel(reason),
  });
  const response = new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", ...headers } });
  return { response, finish: () => finish(), cancelled };
};

// Waits on the render's open stream: a compressor that held the shell back would time the test out here.
const readShell = async (reader: ReadableStreamDefaultReader<Uint8Array>, decode: (bytes: Buffer) => string) => {
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("stream ended before the shell decoded");
    chunks.push(value);
    if (decode(Buffer.concat(chunks)) === shell) return chunks;
  }
};

describe("compressStreamResponse", () => {
  test("sends the shell, decodable, before the render finishes, then the rest", async () => {
    for (const [encoding, decode] of [
      ["br", (bytes: Buffer) => brotliDecompressSync(bytes, { finishFlush: constants.BROTLI_OPERATION_FLUSH })],
      ["gzip", (bytes: Buffer) => gunzipSync(bytes, { finishFlush: constants.Z_SYNC_FLUSH })],
    ] as const) {
      const render = htmlRender();
      const response = compressStreamResponse(req(encoding), render.response);

      expect(response.headers.get("Content-Encoding")).toBe(encoding);
      expect(response.headers.get("Vary")).toContain("Accept-Encoding");
      const reader = (response.body as ReadableStream<Uint8Array>).getReader();
      const chunks = await readShell(reader, (bytes) => decode(bytes).toString());

      render.finish();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      const whole = Buffer.concat(chunks);
      expect((encoding === "br" ? brotliDecompressSync(whole) : gunzipSync(whole)).toString()).toBe(shell + tail);
      expect(whole.byteLength).toBeLessThan((shell + tail).length / 10);
    }
  });

  test("a burst written in many chunks is one wait for a busy loop, not one a chunk", async () => {
    const chunks = Array.from({ length: 200 }, (_, i) => new TextEncoder().encode(`<p>${i}</p>`.repeat(200)));
    const burst = new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const page = new Response(burst, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    let turns = 0;
    let isRead = false;
    const turn = () => {
      if (isRead) return;
      turns += 1;
      Bun.sleepSync(5);
      setImmediate(turn);
    };
    turn();
    const bytes = await compressStreamResponse(req("br"), page).bytes();
    isRead = true;
    expect(brotliDecompressSync(bytes).equals(Buffer.concat(chunks))).toBe(true);
    expect(turns).toBeLessThan(8);
  });

  test("holds back a source faster than the compressor, instead of queueing its whole body", async () => {
    let pulled = 0;
    const chunk = 64 * 1024;
    const source = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          if (pulled++ === 800) controller.close();
          else controller.enqueue(crypto.getRandomValues(new Uint8Array(chunk)));
        },
      },
      { highWaterMark: 0 },
    );
    const csv = new Response(source, { headers: { "content-type": "text/csv" } });
    const reader = (compressStreamResponse(req("br"), csv).body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await Bun.sleep(300);
    expect(pulled * chunk).toBeLessThan(8 * 1024 * 1024);
    await reader.cancel();
  });

  test("cancels the render when the client goes away", async () => {
    const render = htmlRender();
    const response = compressStreamResponse(req("br"), render.response);
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();

    await reader.cancel("client gone");

    expect(await render.cancelled).toBe("client gone");
  });

  test("drops the length, weakens a strong validator and keeps the status and other headers", async () => {
    const render = htmlRender({ "Content-Length": "999", ETag: '"v1"', "Cache-Control": "no-store" });
    const response = compressStreamResponse(req("gzip"), render.response);
    render.finish();

    expect(response.headers.get("Content-Length")).toBeNull();
    expect(response.headers.get("ETag")).toBe('W/"v1"');
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.status).toBe(200);
    expect(gunzipSync(Buffer.from(await response.arrayBuffer())).toString()).toBe(shell + tail);
  });

  test("leaves an encoded, incompressible, unaccepted, ranged or switched-off response as it is", async () => {
    const ranged = new Request("http://localhost/", { headers: { "accept-encoding": "br", range: "bytes=0-9" } });
    const cases: [Request, Response][] = [
      [req("br"), htmlRender({ "Content-Encoding": "gzip" }).response],
      [req("br"), new Response("x".repeat(4096), { headers: { "Content-Type": "image/png" } })],
      [req("br"), new Response("data: tick\n\n".repeat(400), { headers: { "Content-Type": "text/event-stream" } })],
      [req(), htmlRender().response],
      [ranged, htmlRender().response],
      [req("br"), new Response(null, { status: 304 })],
    ];
    for (const [request, response] of cases) expect(compressStreamResponse(request, response)).toBe(response);

    process.env.AKAN_HTTP_COMPRESS = "0";
    const off = htmlRender().response;
    expect(compressStreamResponse(req("br"), off)).toBe(off);
  });

  test("varies a page on Accept-Encoding even when it streams out plain", () => {
    const plain = compressStreamResponse(req(), htmlRender().response);

    expect(plain.headers.get("Content-Encoding")).toBeNull();
    expect(plain.headers.get("Vary")).toBe("Accept-Encoding");
  });
});

describe("compressStreamResponse behind Bun.serve", () => {
  test("survives clients that leave while the compressor finishes a body written at once", async () => {
    const page = Array.from({ length: 60_000 }, (_, i) => `<p>${i} ${Bun.hash(String(i)).toString(36)}</p>`).join("");
    const payload = new TextEncoder().encode(page);
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => uncaught.push(error);
    process.on("uncaughtException", onUncaught);
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            for (let at = 0; at < payload.byteLength; at += 16_384)
              controller.enqueue(payload.subarray(at, at + 16_384));
            controller.close();
          },
        });
        return compressStreamResponse(request, new Response(body, { headers: { "Content-Type": "text/html" } }));
      },
    });
    const leaveAtFirstBytes = (encoding: string) =>
      new Promise<void>((resolve) => {
        const socket = connect({ port: Number(server.port), host: "127.0.0.1" });
        socket.on("error", () => resolve());
        socket.write(`GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: ${encoding}\r\n\r\n`);
        socket.once("data", () => {
          socket.destroy();
          setTimeout(resolve, 20);
        });
      });
    try {
      for (const encoding of ["gzip", "br", "gzip", "br", "gzip", "br"]) await leaveAtFirstBytes(encoding);
      const whole = await fetch(`http://127.0.0.1:${server.port}/`, { headers: { "Accept-Encoding": "br" } });

      expect(await whole.text()).toBe(page);
      await Bun.sleep(50);
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
      server.stop(true);
    }
  });
});

describe("encodedBodyResponse", () => {
  const page = `<!doctype html><html><body>${"<p>안녕 cached</p>".repeat(300)}</body></html>`;
  const htmlHeaders = () => new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });

  test("answers every request from the encodings made once, for whichever the client takes", async () => {
    const encoded = await encodeBody(page);
    expect(encoded.raw).toBeNull();
    expect(encoded.byteLength).toBe(
      (encoded.encodings.br?.byteLength ?? 0) + (encoded.encodings.gzip?.byteLength ?? 0),
    );
    expect(encoded.byteLength).toBeLessThan(Buffer.byteLength(page) / 2);

    for (let i = 0; i < 2; i++) {
      const br = encodedBodyResponse(req("gzip, br"), encoded, { headers: htmlHeaders() });
      expect(br.headers.get("Content-Encoding")).toBe("br");
      expect(br.headers.get("Vary")).toContain("Accept-Encoding");
      expect(br.headers.get("Cache-Control")).toBe("no-store");
      const bytes = Buffer.from(await br.arrayBuffer());
      expect(br.headers.get("Content-Length")).toBe(String(bytes.byteLength));
      expect(brotliDecompressSync(bytes).toString()).toBe(page);
    }

    const gzip = encodedBodyResponse(req("gzip"), encoded, { headers: htmlHeaders() });
    expect(gzip.headers.get("Content-Encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await gzip.arrayBuffer())).toString()).toBe(page);

    const identity = encodedBodyResponse(req(), encoded, { headers: htmlHeaders() });
    expect(identity.headers.get("Content-Encoding")).toBeNull();
    expect(identity.headers.get("Vary")).toBe("Accept-Encoding");
    await expect(identity.text()).resolves.toBe(page);
  });

  test("keeps no encoding of a small body, or with compression switched off, and serves the bytes as they are", async () => {
    const small = await encodeBody("<p>tiny</p>");
    expect(small.encodings).toEqual({});
    const response = encodedBodyResponse(req("br"), small, { headers: htmlHeaders() });
    expect(response.headers.get("Content-Encoding")).toBeNull();
    await expect(response.text()).resolves.toBe("<p>tiny</p>");

    process.env.AKAN_HTTP_COMPRESS = "0";
    const off = await encodeBody(page);
    expect(off.encodings).toEqual({});
    expect(off.byteLength).toBe(Buffer.byteLength(page));
  });

  test("encodes bodies handed in together each to its own bytes", async () => {
    const pages = Array.from({ length: 8 }, (_, idx) => `${page}<i>${idx}</i>`);
    const encoded = await Promise.all(pages.map((html) => encodeBody(html)));
    const texts = encoded.map((body) => encodedBodyResponse(req(), body, { headers: htmlHeaders() }).text());
    await expect(Promise.all(texts)).resolves.toEqual(pages);
  });

  test("sends the raw bytes for a status or range it would not compress", async () => {
    const encoded = await encodeBody(page);
    const notFound = encodedBodyResponse(req("br"), encoded, { status: 404, headers: htmlHeaders() });
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("Content-Encoding")).toBeNull();

    const ranged = new Request("http://localhost/", { headers: { "accept-encoding": "br", range: "bytes=0-9" } });
    expect(encodedBodyResponse(ranged, encoded, { headers: htmlHeaders() }).headers.get("Content-Encoding")).toBeNull();
  });
});

describe("resolveEncodedSidecar", () => {
  test("prefers brotli when both sidecars are accepted", async () => {
    expect((await resolve("gzip, deflate, br"))?.encoding).toBe("br");
  });

  test("falls back to gzip when brotli is not advertised", async () => {
    expect((await resolve("gzip, deflate"))?.encoding).toBe("gzip");
  });

  test("falls back to gzip when the brotli sidecar is missing", async () => {
    expect((await resolve("gzip, br", gzipOnlyPath))?.encoding).toBe("gzip");
  });

  test("serves the raw file when nothing is accepted", async () => {
    expect(await resolve("identity")).toBeNull();
  });

  test("serves the raw file when no sidecar exists", async () => {
    expect(await resolve("gzip, br", bareAssetPath)).toBeNull();
  });

  test("honours q=0 as a refusal", async () => {
    expect((await resolve("br;q=0, gzip"))?.encoding).toBe("gzip");
    expect(await resolve("br;q=0, gzip;q=0")).toBeNull();
  });

  test("treats a wildcard as accepting brotli", async () => {
    expect((await resolve("*"))?.encoding).toBe("br");
  });

  test("does not match a token that merely starts with br", async () => {
    expect(await resolve("brotli")).toBeNull();
  });

  test("serves a WebAssembly module's sidecar", async () => {
    expect((await resolve("gzip, br", wasmPath, "application/wasm"))?.encoding).toBe("br");
  });

  test("skips sidecars for content types that are not compressible", async () => {
    expect(await resolve("gzip, br", assetPath, "font/woff2")).toBeNull();
  });
});

describe("isCompressibleContentType", () => {
  test("refuses an event stream, which has no end to buffer", () => {
    expect(isCompressibleContentType("text/event-stream")).toBe(false);
    expect(isCompressibleContentType("text/html; charset=utf-8")).toBe(true);
    expect(isCompressibleContentType("application/json")).toBe(true);
    expect(isCompressibleContentType("image/png")).toBe(false);
  });

  test("accepts text and the listed application types", () => {
    expect(isCompressibleContentType("text/css; charset=utf-8")).toBe(true);
    expect(isCompressibleContentType("application/javascript")).toBe(true);
    expect(isCompressibleContentType("image/svg+xml")).toBe(true);
    expect(isCompressibleContentType("application/wasm")).toBe(true);
  });

  test("rejects already-compressed binary types", () => {
    expect(isCompressibleContentType("font/woff2")).toBe(false);
    expect(isCompressibleContentType("image/png")).toBe(false);
  });
});

describe("encodedFileResponse behind Bun.serve", () => {
  const { dir: sidecarDir } = TestFolders.make("asset-sidecar");
  const script = `console.log(${JSON.stringify("x".repeat(5000))});`;
  const brBytes = Buffer.from("brotli-sidecar-".repeat(300));
  const gzBytes = Buffer.from("gzip-sidecar-".repeat(200));
  const write = (name: string, parts: { raw?: string; br?: Buffer; gz?: Buffer }) => {
    const file = path.join(sidecarDir, name);
    if (parts.raw !== undefined) fs.writeFileSync(file, parts.raw);
    if (parts.br) fs.writeFileSync(`${file}.br`, parts.br);
    if (parts.gz) fs.writeFileSync(`${file}.gz`, parts.gz);
    return file;
  };
  const withServer = async (
    filePath: string,
    run: (url: string) => Promise<void>,
    env: { NODE_ENV: string; AKAN_COMMAND_TYPE?: string } = { NODE_ENV: "production" },
  ) => {
    const before = { node: process.env.NODE_ENV, command: process.env.AKAN_COMMAND_TYPE };
    process.env.NODE_ENV = env.NODE_ENV;
    if (env.AKAN_COMMAND_TYPE) process.env.AKAN_COMMAND_TYPE = env.AKAN_COMMAND_TYPE;
    else delete process.env.AKAN_COMMAND_TYPE;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) =>
        await encodedFileResponse(
          request,
          filePath,
          "text/javascript",
          new Headers({
            "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "public, max-age=31536000, immutable",
            ETag: 'W/"abc"',
          }),
        ),
    });
    try {
      await run(`http://127.0.0.1:${server.port}/`);
    } finally {
      server.stop(true);
      if (before.node === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = before.node;
      if (before.command === undefined) delete process.env.AKAN_COMMAND_TYPE;
      else process.env.AKAN_COMMAND_TYPE = before.command;
    }
  };
  const get = (url: string, acceptEncoding: string, method = "GET") =>
    fetch(url, { method, headers: { "accept-encoding": acceptEncoding }, decompress: false });

  test("answers each encoding and HEAD with the sidecar's own bytes and headers", async () => {
    const file = write("full.js", { raw: script, br: brBytes, gz: gzBytes });
    await withServer(file, async (url) => {
      for (const [acceptEncoding, encoding, bytes] of [
        ["br, gzip", "br", brBytes],
        ["gzip", "gzip", gzBytes],
      ] as const) {
        const res = await get(url, acceptEncoding);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-encoding")).toBe(encoding);
        expect(res.headers.get("content-length")).toBe(String(bytes.length));
        expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
        expect(res.headers.get("etag")).toBe('W/"abc"');
        expect(res.headers.get("vary")).toBe("Accept-Encoding");
        expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);

        const head = await get(url, acceptEncoding, "HEAD");
        expect(head.status).toBe(200);
        expect(head.headers.get("content-encoding")).toBe(encoding);
        expect(head.headers.get("content-length")).toBe(String(bytes.length));
        expect(head.headers.get("vary")).toBe("Accept-Encoding");
        expect((await head.arrayBuffer()).byteLength).toBe(0);
      }
      const plain = await get(url, "identity");
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(await plain.text()).toBe(script);
    });
  });

  test("a Range request on an encoded asset gets the whole sidecar with 200, in range or not", async () => {
    const file = write("ranged.js", { raw: script, br: brBytes, gz: gzBytes });
    await withServer(file, async (url) => {
      for (const [encoding, bytes] of [
        ["br", brBytes],
        ["gzip", gzBytes],
      ] as const) {
        for (const range of ["bytes=0-9", "bytes=999999-1000000"]) {
          const res = await fetch(url, { headers: { "accept-encoding": encoding, range }, decompress: false });
          expect(res.status).toBe(200);
          expect(res.headers.get("content-encoding")).toBe(encoding);
          expect(res.headers.get("content-length")).toBe(String(bytes.length));
          expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
        }
      }
    });
  });

  test("in production a sidecar that grows or disappears never answers with a Content-Length its body does not match", async () => {
    const file = write("changing.js", { raw: script, br: brBytes, gz: gzBytes });
    await withServer(file, async (url) => {
      const first = await get(url, "br, gzip");
      expect(first.headers.get("content-encoding")).toBe("br");
      await first.arrayBuffer();

      const grown = Buffer.concat([brBytes, Buffer.from("more")]);
      fs.writeFileSync(`${file}.br`, grown);
      const second = await get(url, "br, gzip");
      expect(second.headers.get("content-encoding")).toBe("br");
      expect(second.headers.get("content-length")).toBe(String(grown.length));
      expect(Buffer.from(await second.arrayBuffer()).equals(grown)).toBe(true);

      fs.rmSync(`${file}.br`);
      const third = await get(url, "br, gzip");
      expect(third.headers.get("content-encoding")).toBe("gzip");
      expect(Buffer.from(await third.arrayBuffer()).equals(gzBytes)).toBe(true);

      fs.rmSync(`${file}.gz`);
      const fourth = await get(url, "br, gzip");
      expect(fourth.headers.get("content-encoding")).toBeNull();
      expect(fourth.headers.get("content-length")).toBe(String(script.length));
      expect(await fourth.text()).toBe(script);
    });
  });

  test("in production the existence of a sidecar is remembered, in development it is looked up again", async () => {
    for (const [env, remembered] of [
      [{ NODE_ENV: "production" }, true],
      [{ NODE_ENV: "development" }, false],
      [{ NODE_ENV: "production", AKAN_COMMAND_TYPE: "start" }, false],
    ] as const) {
      const file = write(`memo-${env.NODE_ENV}-${remembered}.js`, { raw: script });
      await withServer(
        file,
        async (url) => {
          const before = await get(url, "br");
          expect(before.headers.get("content-encoding")).toBeNull();
          await before.arrayBuffer();
          fs.writeFileSync(`${file}.br`, brBytes);
          const after = await get(url, "br");
          expect(after.headers.get("content-encoding")).toBe(remembered ? null : "br");
          await after.arrayBuffer();
        },
        env,
      );
    }
  });

  test("in development a replaced or deleted sidecar is seen on the next request", async () => {
    const file = write("dev.js", { raw: script, br: brBytes });
    await withServer(
      file,
      async (url) => {
        const first = await get(url, "br");
        expect(Buffer.from(await first.arrayBuffer()).equals(brBytes)).toBe(true);
        const replaced = Buffer.from("replaced-");
        fs.writeFileSync(`${file}.br`, replaced);
        const second = await get(url, "br");
        expect(second.headers.get("content-length")).toBe(String(replaced.length));
        expect(Buffer.from(await second.arrayBuffer()).equals(replaced)).toBe(true);
        fs.rmSync(`${file}.br`);
        const third = await get(url, "br");
        expect(third.headers.get("content-encoding")).toBeNull();
        expect(await third.text()).toBe(script);
      },
      { NODE_ENV: "development" },
    );
  });
});
