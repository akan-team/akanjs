import { describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { Readable } from "node:stream";
import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";
import { createFromNodeStream } from "react-server-dom-webpack/client.node";
import { createRequestStore, getRequestStore, headers } from "../../fetch/requestStorage";
import { ModulePreloadPlan } from "../artifact/modulePreloadPlan";
import { createInitialRscStream } from "../browser/rscInlineStream";
import {
  joinBytes,
  mixedFlight,
  mixedFlightRows,
  offsetsWhereOutputDiffers,
  readBytes,
  rowShapedBytes,
  rowShapedText,
  streamOfChunks,
  textRow,
} from "../shared/flightRows.fixture";
import {
  createInlineRscScript,
  createSoftRedirectScript,
  encodeInlineRscChunk,
  SsrInlineScripts,
} from "../shared/ssrInlineScripts";
import type { SsrFromRscInput } from "../shared/ssrTypes";
import {
  interleaveRscScriptsWithHtml,
  sanitizeFlightForClientStream,
  sanitizeFlightForSsrStream,
  SsrChunkRegistry,
  SsrFromRscRenderer,
} from "./ssrFromRscRenderer";
import { renderOverlappingVisitors } from "./ssrRequestScope.fixture";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const rscBootstrap = `<script>self.__RSC_CHUNKS__=[];self.__RSC_PUSH__=function(type,data){self.__RSC_CHUNKS__.push([type,data]);};</script>`;
const closeTags = SsrInlineScripts.endTags("");

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function textStream(chunks: Array<{ text: string; delayMs?: number }>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        if (chunk.delayMs) await sleep(chunk.delayMs);
        controller.enqueue(encoder.encode(chunk.text));
      }
      controller.close();
    },
  });
}

function byteStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function heldHtmlStream(first = `<main>first${rscBootstrap}`): {
  stream: ReadableStream<Uint8Array>;
  release: () => void;
} {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(first));
      await released;
      controller.enqueue(encoder.encode("second</main>"));
      controller.close();
    },
  });
  return { stream, release };
}

describe("SsrChunkRegistry", () => {
  test("evicts least recently used chunk groups while preserving aliases", () => {
    const registry = new SsrChunkRegistry<Record<string, string>>(4);
    const modA = { name: "a" };
    const modB = { name: "b" };
    const modC = { name: "c" };

    registry.set(["/a.js?v=1", "/a.js"], modA);
    registry.set(["/b.js?v=1", "/b.js"], modB);
    expect(registry.size).toBe(4);

    expect(registry.get("/a.js")).toBe(modA);
    registry.set(["/c.js?v=1", "/c.js"], modC);

    expect(registry.size).toBe(4);
    expect(registry.evictionCount).toBe(1);
    expect(registry.get("/a.js?v=1")).toBe(modA);
    expect(registry.get("/b.js")).toBeUndefined();
    expect(registry.get("/b.js?v=1")).toBeUndefined();
    expect(registry.get("/c.js")).toBe(modC);
  });
});

describe("SSR webpack shim", () => {
  test("refuses a client module no chunk load brought in as notInitialized", () => {
    const { __webpack_require__ } = globalThis as unknown as { __webpack_require__: (id: string) => unknown };
    let failure: unknown;
    try {
      __webpack_require__("/_akan/client/never-loaded.js");
    } catch (error) {
      failure = error;
    }
    expect(AkanError.is(failure, "notInitialized")).toBe(true);
    expect(failure).toMatchObject({
      statusCode: 500,
      message: "[ssrFromRsc] module not loaded yet: /_akan/client/never-loaded.js",
    });
  });
});

describe("inline RSC chunks", () => {
  test("encodes valid UTF-8 chunks as strings", () => {
    const bytes = new TextEncoder().encode("hello 한글");

    expect(encodeInlineRscChunk(bytes)).toEqual([1, "hello 한글"]);
  });

  test("falls back to base64 for invalid UTF-8 chunks", () => {
    expect(encodeInlineRscChunk(new Uint8Array([0xff]))).toEqual([3, "/w=="]);
  });

  test("escapes script-breaking UTF-8 payloads", () => {
    const script = createInlineRscScript(new TextEncoder().encode(`</script><!--\u2028\u2029`));

    expect(script).toContain('<script type="application/json" data-akan="">[1,');
    expect(script).not.toContain("</script><!--");
    expect(script).toContain("\\u003c/script\\u003e\\u003c!--\\u2028\\u2029");
  });

  test("adds a no-JS meta refresh fallback for soft redirects", () => {
    const script = createSoftRedirectScript({
      type: "redirect",
      location: `/login?next=/a&label="x"`,
      method: "replace",
      status: 307,
    });

    expect(script).toContain(
      `<noscript><meta http-equiv="refresh" content="0;url=/login?next=/a&amp;label=&quot;x&quot;"></noscript>`,
    );
    expect(script).toContain(`["redirect","replace","/login?next=/a\\u0026label=\\"x\\""]</script>`);
  });

  test("replaces Akan redirect error rows for browser-bound Flight", async () => {
    const raw = [
      ':HL["/style.css","stylesheet"]\n',
      'c7:D{"time":1}\n',
      'c7:E{"digest":"AKAN_REDIRECT","name":"AkanRedirectError","message":"Redirect to /target"}\n',
    ].join("");
    const stream = textStream([{ text: raw.slice(0, 20) }, { text: raw.slice(20) }]);
    const output = await new Response(sanitizeFlightForClientStream(stream)).text();

    expect(output).toContain(':HL["/style.css","style"]');
    expect(output).toContain("c7:null\n");
    expect(output).not.toContain("AKAN_REDIRECT");
    expect(output).not.toContain("AkanRedirectError");
  });

  test("replaces encoded Akan redirect digest rows for browser-bound Flight", async () => {
    const raw = 'c8:E{"digest":"AKAN_REDIRECT;push;308;%2Flogin%3Fnext%3D%252Fdashboard","name":"Error"}\n';
    const output = await new Response(sanitizeFlightForClientStream(textStream([{ text: raw }]))).text();

    expect(output).toBe("c8:null\n");
  });

  test("preserves non UTF-8 rows while sanitizing adjacent text rows", async () => {
    const invalidRow = new Uint8Array([0xff, 0x00, 0x0a]);
    const stylesheetRow = encoder.encode(':HL["/style.css","stylesheet"]\n');
    const output = new Uint8Array(
      await new Response(sanitizeFlightForClientStream(byteStream([invalidRow, stylesheetRow]))).arrayBuffer(),
    );
    const rewrittenStylesheetRow = encoder.encode(':HL["/style.css","style"]\n');

    expect([...output.slice(0, invalidRow.byteLength)]).toEqual([...invalidRow]);
    expect([...output.slice(invalidRow.byteLength)]).toEqual([...rewrittenStylesheetRow]);
  });

  test("sanitizes complete rows split across arbitrary byte boundaries", async () => {
    const raw = encoder.encode(
      [
        'a:D{"text":"한글 😀"}\n',
        ':HL["/style.css","stylesheet"]\n',
        'c7:E{"digest":"AKAN_REDIRECT","name":"AkanRedirectError","message":"Redirect"}\n',
      ].join(""),
    );
    const output = await new Response(
      sanitizeFlightForClientStream(byteStream([raw.slice(0, 7), raw.slice(7, 31), raw.slice(31)])),
    ).text();

    expect(output).toContain('a:D{"text":"한글 😀"}\n');
    expect(output).toContain(':HL["/style.css","style"]\n');
    expect(output).toContain("c7:null\n");
    expect(output).not.toContain("AKAN_REDIRECT");
  });

  test("drops debug info rows only for the SSR decoder branch", async () => {
    const raw = encoder.encode(['a:D{"time":1}\n', 'b:["$","main",null,{}]\n'].join(""));
    const clientOutput = await new Response(sanitizeFlightForClientStream(byteStream([raw]))).text();
    const ssrOutput = await new Response(
      sanitizeFlightForSsrStream(byteStream([raw.slice(0, 5), raw.slice(5, 18), raw.slice(18)])),
    ).text();

    expect(clientOutput).toContain('a:D{"time":1}\n');
    expect(ssrOutput).toBe('b:["$","main",null,{}]\n');
  });

  test("preserves non-redirect error rows for React Flight error handling", async () => {
    const raw = [
      'nf:E{"digest":"AKAN_NOT_FOUND","name":"AkanNotFoundError","message":"Not Found"}\n',
      'er:E{"digest":"AKAN_RENDER_ERROR","name":"Error","message":"Boom"}\n',
    ].join("");
    const output = await new Response(sanitizeFlightForClientStream(textStream([{ text: raw }]))).text();

    expect(output).toBe(raw);
  });

  test("passes a long text row through both branches byte for byte, though its lines look like rows", async () => {
    const flight = joinBytes(textRow("1", rowShapedText), '0:"$1"\n');
    const ssrOutput = await readBytes(sanitizeFlightForSsrStream(streamOfChunks([flight])));
    const clientOutput = await readBytes(sanitizeFlightForClientStream(streamOfChunks([flight])));

    expect(decoder.decode(ssrOutput)).toBe(decoder.decode(flight));
    expect(decoder.decode(clientOutput)).toBe(decoder.decode(flight));
    const decoded = await Promise.resolve(
      createFromNodeStream<string>(Readable.from([ssrOutput]), { moduleLoading: null, moduleMap: {} }),
    );
    expect(decoded).toBe(rowShapedText);
  });

  test("sanitizes the same rows wherever a chunk boundary falls", async () => {
    const rows = mixedFlightRows;
    const clientExpected = joinBytes(
      ':HL["/style.css","style"]\n',
      rows.debug,
      rows.text,
      rows.bytes,
      rows.empty,
      "c7:null\n",
      rows.model,
    );
    const ssrExpected = joinBytes(rows.hint, rows.text, rows.bytes, rows.empty, "c7:null\n", rows.model);

    expect(await offsetsWhereOutputDiffers(mixedFlight, clientExpected, sanitizeFlightForClientStream)).toEqual([]);
    expect(await offsetsWhereOutputDiffers(mixedFlight, ssrExpected, sanitizeFlightForSsrStream)).toEqual([]);
    const ssrOutput = await readBytes(sanitizeFlightForSsrStream(streamOfChunks([mixedFlight])));
    const decoded = await Promise.resolve(
      createFromNodeStream<{ text: string; bytes: Uint8Array; empty: ArrayBuffer }>(Readable.from([ssrOutput]), {
        moduleLoading: null,
        moduleMap: {},
      }),
    );
    expect(decoded.text).toBe(rowShapedText);
    expect([...decoded.bytes]).toEqual([...rowShapedBytes]);
    expect(decoded.empty.byteLength).toBe(0);
  });
});

describe("inline RSC interleaving", () => {
  test("writes the ready Flight rows and starts the client where the HTML pauses", async () => {
    const html = heldHtmlStream("<main>shell</main>");
    const reader = interleaveRscScriptsWithHtml(html.stream, textStream([{ text: "A" }]), { token: "t0" }).getReader();
    const rows = createInlineRscScript(encoder.encode("A"), "t0");
    const start = SsrInlineScripts.startTags("t0");
    const read = async () => decoder.decode((await reader.read()).value);
    let paused = "";
    while (!paused.includes(rows)) paused += await read();

    expect(paused.indexOf(start)).toBeGreaterThan(paused.indexOf("shell</main>"));
    expect(paused).not.toContain(SsrInlineScripts.endTags("t0"));

    html.release();
    let rest = "";
    for (let next = await reader.read(); !next.done; next = await reader.read()) rest += decoder.decode(next.value);
    expect(rest).toContain("second</main>");
    expect(rest).not.toContain(start);
    expect(rest.endsWith(SsrInlineScripts.endTags("t0"))).toBe(true);
  });

  test("writes nothing between two chunks of one flush, nor where a chunk ends inside a tag", async () => {
    const whole = "<main><a>one</a><path d='M1 2'></path></main>";
    const ofOneFlush = byteStream(
      ["<main><a>", "one</a>", "<path d='M1 2'></path></main>"].map((text) => encoder.encode(text)),
    );
    const cutInsideATag = textStream([
      { text: "<main><a>one</a><path d='M1 " },
      { text: "2'></path></main>", delayMs: 20 },
    ]);

    for (const html of [ofOneFlush, cutInsideATag])
      expect(await new Response(interleaveRscScriptsWithHtml(html, textStream([{ text: "A" }]))).text()).toStartWith(
        whole,
      );
  });

  test("does not wait for delayed RSC chunks before flushing HTML", async () => {
    const html = textStream([{ text: `<main>one${rscBootstrap}` }, { text: "two</main>" }]);
    const rsc = textStream([{ text: "late", delayMs: 20 }]);
    const output = await new Response(interleaveRscScriptsWithHtml(html, rsc)).text();
    const firstHtmlIndex = output.indexOf("<main>one");
    const secondHtmlIndex = output.indexOf("two</main>");
    const scriptIndex = output.indexOf(createInlineRscScript(encoder.encode("late")));

    expect(firstHtmlIndex).toBeGreaterThanOrEqual(0);
    expect(secondHtmlIndex).toBeGreaterThan(firstHtmlIndex);
    expect(scriptIndex).toBeGreaterThan(secondHtmlIndex);
    expect(output).toContain(closeTags);
  });

  test("flushes the first HTML and RSC script before a delayed second Flight chunk", async () => {
    const firstScript = createInlineRscScript(encoder.encode("first"));
    const secondScript = createInlineRscScript(encoder.encode("second"));
    let releaseSecond!: () => void;
    let secondReleased = false;
    const html = textStream([
      { text: `<main>shell${rscBootstrap}`, delayMs: 5 },
      { text: "tail</main>", delayMs: 20 },
    ]);
    const rsc = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode("first"));
        await new Promise<void>((resolve) => {
          releaseSecond = () => {
            secondReleased = true;
            resolve();
          };
        });
        controller.enqueue(encoder.encode("second"));
        controller.close();
      },
    });
    const reader = interleaveRscScriptsWithHtml(html, rsc).getReader();
    let output = "";

    while (!output.includes(firstScript)) {
      const next = await Promise.race([reader.read(), sleep(30).then(() => null)]);
      if (!next) throw new Error("timed out waiting for the first streamed RSC script");
      expect(next.done).toBe(false);
      output += decoder.decode(next.value);
    }

    expect(output).toContain("<main>shell");
    expect(output).toContain(firstScript);
    expect(output).not.toContain(secondScript);
    expect(secondReleased).toBe(false);

    releaseSecond();
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      output += decoder.decode(next.value);
    }

    expect(output).toContain(secondScript);
    expect(output).toContain(closeTags);
  });

  test("starts the client at the end of an HTML that never paused, and closes the Flight after its last rows", async () => {
    const html = textStream([{ text: `<main>shell${rscBootstrap}</main>` }]);
    const rsc = textStream([{ text: "final", delayMs: 20 }]);
    const output = await new Response(interleaveRscScriptsWithHtml(html, rsc, { token: "t0" })).text();
    const rows = `${createInlineRscScript(encoder.encode("final"), "t0")}${SsrInlineScripts.flushTag}`;

    expect(output).toBe(
      `<main>shell${rscBootstrap}</main>${SsrInlineScripts.startTags("t0")}${rows}${SsrInlineScripts.endTags("t0")}`,
    );
  });

  test("sends a late redirect at once while a section is still to come", async () => {
    const redirect = {
      type: "redirect" as const,
      location: "/login?next=%2Fdashboard",
      method: "replace" as const,
      status: 307 as const,
    };
    const html = heldHtmlStream("<main>shell</main>");
    const reader = interleaveRscScriptsWithHtml(html.stream, textStream([{ text: "flight" }]), {
      lateControl: sleep(8).then(() => redirect),
    }).getReader();
    let paused = "";
    while (!paused.includes(createSoftRedirectScript(redirect))) paused += decoder.decode((await reader.read()).value);

    expect(paused).toStartWith("<main>shell</main>");
    expect(paused).toContain(createInlineRscScript(encoder.encode("flight")));
    expect(paused).not.toContain("second</main>");
    html.release();
    await reader.cancel();
  });

  test("flushes complete RSC stream after a late redirect", async () => {
    const redirect = {
      type: "redirect" as const,
      location: "/login",
      method: "replace" as const,
      status: 307 as const,
    };
    const html = textStream([{ text: `<main>shell${rscBootstrap}</main>` }]);
    const rsc = textStream([{ text: "before" }, { text: "after", delayMs: 15 }]);
    const output = await new Response(
      interleaveRscScriptsWithHtml(html, rsc, { lateControl: sleep(5).then(() => redirect) }),
    ).text();
    const redirectIndex = output.indexOf(createSoftRedirectScript(redirect));
    const beforeIndex = output.indexOf(createInlineRscScript(encoder.encode("before")));
    const afterIndex = output.indexOf(createInlineRscScript(encoder.encode("after")));
    const closeIndex = output.indexOf(closeTags);

    expect(redirectIndex).toBeGreaterThanOrEqual(0);
    expect(beforeIndex).toBeGreaterThanOrEqual(0);
    expect(afterIndex).toBeGreaterThan(beforeIndex);
    expect(closeIndex).toBeGreaterThan(afterIndex);
  });

  test("bounds pending RSC bytes while preserving HTML-first flushing", async () => {
    let maxPending = 0;
    const html = textStream([
      { text: `<main>first${rscBootstrap}`, delayMs: 20 },
      { text: "second</main>", delayMs: 20 },
    ]);
    const rsc = textStream([{ text: "AAAA" }, { text: "BB" }, { text: "C" }]);
    const output = await new Response(
      interleaveRscScriptsWithHtml(html, rsc, {
        maxPendingRscBytes: 4,
        onPendingRscBytes: (bytes) => {
          maxPending = Math.max(maxPending, bytes);
        },
      }),
    ).text();

    expect(maxPending).toBe(4);
    expect(output.indexOf("<main>first")).toBeGreaterThanOrEqual(0);
    expect(output).toContain(createInlineRscScript(encoder.encode("AAAA")));
    expect(output).toContain(createInlineRscScript(encoder.encode("BB")));
    expect(output).toContain(createInlineRscScript(encoder.encode("C")));
    expect(output).toContain("second</main>");
  });

  test("reads no RSC chunk past the byte cap while the HTML stands inside a tag", async () => {
    const html = heldHtmlStream("<main class='");
    const chunks = ["AAAA", "BB", "C"].map((text) => encoder.encode(text));
    let pulls = 0;
    const rsc = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const chunk = chunks[pulls];
          pulls += 1;
          if (chunk) controller.enqueue(chunk);
          else controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const output = new Response(interleaveRscScriptsWithHtml(html.stream, rsc, { maxPendingRscBytes: 4 })).text();
    await sleep(20);
    const pullsBeforeHtmlEnds = pulls;
    html.release();

    expect(await output).toContain(createInlineRscScript(encoder.encode("C")));
    expect(pullsBeforeHtmlEnds).toBe(1);
  });

  test("encodes no RSC script in the turn that passes the shell on", async () => {
    const html = heldHtmlStream("<main>shell</main>");
    const flight = encoder.encode('0:"a"\n');
    const encode = spyOn(TextEncoder.prototype, "encode");
    const encoded = () => encode.mock.calls.filter(([text]) => text === createInlineRscScript(flight)).length;
    try {
      const reader = interleaveRscScriptsWithHtml(html.stream, byteStream([flight])).getReader();
      await reader.read();
      const withTheShell = encoded();
      await sleep(20);

      expect({ withTheShell, onceItPaused: encoded() }).toEqual({ withTheShell: 0, onceItPaused: 1 });
      await reader.cancel();
    } finally {
      encode.mockRestore();
    }
  });

  test("propagates consumer cancel to upstream streams once", async () => {
    let htmlCancelled = 0;
    let rscCancelled = 0;
    let cancelCount = 0;
    const reason = new Error("client disconnected");
    const html = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`<main>shell${rscBootstrap}`));
      },
      cancel() {
        htmlCancelled += 1;
      },
    });
    const rsc = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("flight"));
      },
      cancel() {
        rscCancelled += 1;
      },
    });
    const reader = interleaveRscScriptsWithHtml(html, rsc, {
      onCancel: (actualReason) => {
        cancelCount += 1;
        expect(actualReason).toBe(reason);
      },
    }).getReader();

    await reader.read();
    await reader.cancel(reason);
    await reader.cancel(reason);

    expect(cancelCount).toBe(1);
    expect(htmlCancelled).toBe(1);
    expect(rscCancelled).toBe(1);
  });
});

describe("document Flight scripts", () => {
  const pushesOf = (page: string): Array<[1, string] | [3, string]> =>
    Array.from(
      page.matchAll(/<script type="application\/json" data-akan="">\[([13]),("(?:[^"\\]|\\.)*")\]<\/script>/g),
      ([, type, data]) => (type === "3" ? [3, JSON.parse(data ?? "")] : [1, JSON.parse(data ?? "")]),
    );
  const documentOf = (flight: ReadableStream<Uint8Array>) =>
    interleaveRscScriptsWithHtml(
      textStream([{ text: `<main>shell${rscBootstrap}</main>` }]),
      sanitizeFlightForClientStream(flight),
    );
  const browserFlightOf = async (page: string): Promise<Uint8Array> => {
    globalThis.__RSC_CHUNKS__ = pushesOf(page);
    globalThis.__RSC_CLOSED__ = true;
    try {
      return await readBytes(createInitialRscStream());
    } finally {
      globalThis.__RSC_CHUNKS__ = undefined;
      globalThis.__RSC_CLOSED__ = undefined;
    }
  };

  test("lets the browser reassemble the sanitized Flight wherever a chunk boundary falls", async () => {
    const rows = mixedFlightRows;
    const expected = joinBytes(
      ':HL["/style.css","style"]\n',
      rows.debug,
      rows.text,
      rows.bytes,
      rows.empty,
      "c7:null\n",
      rows.model,
    );
    const throughDocument = (flight: ReadableStream<Uint8Array>) =>
      new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(await browserFlightOf(await new Response(documentOf(flight)).text()));
          controller.close();
        },
      });

    expect(await offsetsWhereOutputDiffers(mixedFlight, expected, throughDocument)).toEqual([]);
  });

  test("inlines the rows of one Flight chunk as one script, and a binary row as a base64 script of its own", async () => {
    const page = await new Response(documentOf(streamOfChunks([mixedFlight]))).text();

    expect(pushesOf(page).map(([type]) => type)).toEqual([1, 3, 1]);
  });

  test("sends the rows a Flight chunk completes before the next chunk arrives", async () => {
    let releaseSecond!: () => void;
    let secondReleased = false;
    const flight = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode('1:"a"\n2:"b"\n3:"pa'));
        await new Promise<void>((resolve) => {
          releaseSecond = () => {
            secondReleased = true;
            resolve();
          };
        });
        controller.enqueue(encoder.encode('rtial"\n'));
        controller.close();
      },
    });
    const reader = documentOf(flight).getReader();
    const firstScript = createInlineRscScript(encoder.encode('1:"a"\n2:"b"\n'));
    let page = "";
    while (!page.includes(firstScript)) {
      const next = await Promise.race([reader.read(), sleep(30).then(() => null)]);
      if (!next || next.done) throw new Error("timed out waiting for the first chunk's rows");
      page += decoder.decode(next.value);
    }

    expect(secondReleased).toBe(false);
    releaseSecond();
    for (let next = await reader.read(); !next.done; next = await reader.read()) page += decoder.decode(next.value);
    expect(pushesOf(page)).toEqual([
      [1, '1:"a"\n2:"b"\n'],
      [1, '3:"partial"\n'],
    ]);
  });
});

describe("SsrFromRscRenderer.render with a late redirect", () => {
  const redirect = { type: "redirect", location: "/login", method: "replace", status: 307 } as const;
  const renderCut = async (rows: string[]) => {
    const written: string[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown) => void unhandled.push(error);
    const stderr = spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    });
    const consoleError = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      written.push(args.map(String).join(" "));
    });
    process.on("unhandledRejection", onUnhandled);
    try {
      const html = await new SsrFromRscRenderer()
        .render({
          request: new Request("https://example.test/en/private"),
          rscStream: textStream(rows.map((text) => ({ text, delayMs: 5 }))),
          ssrManifest: { moduleLoading: null, moduleMap: {} },
          lateControl: sleep(1).then(() => redirect),
        })
        .then((stream) => new Response(stream).text());
      await sleep(30);
      return { html, written, unhandled };
    } finally {
      process.off("unhandledRejection", onUnhandled);
      stderr.mockRestore();
      consoleError.mockRestore();
    }
  };

  test("a Flight stream cut before its root redirects without a word on stderr", async () => {
    const { html, written, unhandled } = await renderCut([]);
    expect(html).toContain('["redirect","replace","/login"]');
    expect(written).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  test("a Flight stream cut inside a suspended boundary redirects without a word on stderr", async () => {
    const { html, written, unhandled } = await renderCut([
      `0:["$","html",null,{"children":["$","body",null,{"children":["$","$Sreact.suspense",null,{"fallback":"x","children":"$L1"}]}]}]\n`,
    ]);
    expect(html).toContain('["redirect","replace","/login"]');
    expect(written).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  test("a shell that fails rejects the render with its error", async () => {
    const logged = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      const rows = [
        `0:["$","html",null,{"children":["$","body",null,{"children":"$L1"}]}]\n`,
        `1:E${JSON.stringify({ message: "page broke", stack: "", env: "Server", digest: "" })}\n`,
      ];
      const result = await new SsrFromRscRenderer()
        .render({
          request: new Request("https://example.test/en/broken"),
          rscStream: textStream([{ text: rows[0] as string }, { text: rows[1] as string, delayMs: 10 }]),
          ssrManifest: { moduleLoading: null, moduleMap: {} },
          lateControl: Promise.resolve(null),
        })
        .then(
          () => "rendered",
          (error: unknown) => String(error),
        );
      expect(result).toBe("Error: page broke");
    } finally {
      logged.mockRestore();
    }
  });
});

describe("SsrFromRscRenderer.holdPostShellErrors", () => {
  const withRejectionWatch = async (fn: () => void | Promise<void>): Promise<unknown[]> => {
    const seen: unknown[] = [];
    const collect = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", collect);
    try {
      await fn();
      await sleep(50);
    } finally {
      process.off("unhandledRejection", collect);
    }
    return seen;
  };

  test("a post-shell rejection reaches the reporter and never the process", async () => {
    const reported: unknown[] = [];
    const boom = new Error("Aborted, errored or already flushed boundaries should not be flushed again.");

    const seen = await withRejectionWatch(() => {
      SsrFromRscRenderer.holdPostShellErrors({ allReady: Promise.reject(boom) }, (error) => reported.push(error));
    });

    expect(reported).toEqual([boom]);
    expect(seen).toEqual([]);
  });

  test("a resolving allReady reports nothing", async () => {
    const reported: unknown[] = [];

    const seen = await withRejectionWatch(() => {
      SsrFromRscRenderer.holdPostShellErrors({ allReady: Promise.resolve() }, (error) => reported.push(error));
    });

    expect(reported).toEqual([]);
    expect(seen).toEqual([]);
  });

  test("a real react-dom stream cancelled mid-flight leaves the process clean", async () => {
    const { renderToReadableStream } = await import("react-dom/server.browser");

    const seen = await withRejectionWatch(async () => {
      const stream = await renderToReadableStream(
        {
          $$typeof: Symbol.for("react.transitional.element"),
          type: "div",
          key: null,
          props: { children: "shell" },
          ref: null,
        } as never,
        { onError: () => "digest" },
      );
      SsrFromRscRenderer.holdPostShellErrors(stream, () => {});
      const reader = stream.getReader();
      await reader.read();
      await reader.cancel("client went away").catch(() => {});
    });

    expect(seen).toEqual([]);
  });
});

describe("SsrFromRscRenderer.renderDocument", () => {
  const renderLargeBoundary = async (options: { waitForAllReady?: boolean; inlineBoundaries?: boolean }) => {
    const { createElement, Suspense, use } = await import("react");
    const body = sleep(20).then(() => "x".repeat(30_000));
    const Article = () => createElement("main", null, createElement("h1", null, "Indexed headline"), use(body));
    const page = createElement(
      "html",
      null,
      createElement(
        "body",
        null,
        createElement(Suspense, { fallback: createElement("p", null, "Loading") }, createElement(Article)),
      ),
    );
    const stream = await SsrFromRscRenderer.renderDocument(page, { onError: () => {}, ...options });
    return await new Response(stream).text();
  };

  test("a browser gets the fallback first and the boundary in a segment its script reveals", async () => {
    const html = await renderLargeBoundary({});

    expect(html).toContain("<p>Loading</p>");
    expect(html).toContain('<div hidden id="S:');
  });

  test("a blocking route gets a large boundary in place, with no fallback for a throttled reveal to replace", async () => {
    const html = await renderLargeBoundary({ waitForAllReady: true });

    expect(html).not.toContain('<div hidden id="S:');
    expect(html).not.toContain("<p>Loading</p>");
    expect(html).toContain("<h1>Indexed headline</h1>");
  });

  test("a crawler gets every boundary in place, readable without a script", async () => {
    const html = await renderLargeBoundary({ inlineBoundaries: true });

    expect(html).not.toContain('<div hidden id="S:');
    expect(html).not.toContain("<p>Loading</p>");
    expect(html).toContain("<h1>Indexed headline</h1>");
  });
});

describe("SsrFromRscRenderer.render of a page with a slow section", () => {
  test("starts the client as soon as the shell is out, ahead of the section", async () => {
    const section = Promise.withResolvers<void>();
    const stream = await new SsrFromRscRenderer().render({
      rscStream: new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(
            encoder.encode(
              '0:["$","html",null,{"children":[["$","head","head",{}],["$","body","body",{"children":[["$","button","b",{"children":"press"}],["$","$Sreact.suspense","s",{"fallback":"Loading","children":"$L1"}]]}]]}]\n',
            ),
          );
          await section.promise;
          controller.enqueue(encoder.encode('1:["$","p",null,{"children":"The slow section"}]\n'));
          controller.close();
        },
      }),
      ssrManifest: { moduleLoading: null, moduleMap: {} },
      bootstrapModules: ["/_akan/rsc-client.js"],
    });
    const reader = stream.getReader();
    let shell = "";
    while (!shell.includes('["start"]')) shell += decoder.decode((await reader.read()).value);
    section.resolve();
    let rest = "";
    for (let next = await reader.read(); !next.done; next = await reader.read()) rest += decoder.decode(next.value);

    expect(shell).toContain("press</button>");
    expect(shell).not.toContain("The slow section");
    expect(rest).toContain("<p>The slow section</p>");
    expect(rest).toContain('["end"]');
  });
});

describe("SsrFromRscRenderer cancel", () => {
  const cancelPendingDocument = async (reason: unknown) => {
    const logged: string[] = [];
    const spy = spyOn(Logger.prototype, "error").mockImplementation((message: unknown) => {
      logged.push(String(message));
    });
    try {
      const pendingBoundary =
        '0:["$","html",null,{"children":["$","body",null,{"children":["$","$Sreact.suspense",null,{"fallback":"Loading","children":"$L1"}]}]}]\n';
      const html = await new SsrFromRscRenderer().render({
        request: new Request("https://example.test/en/office", { method: "HEAD" }),
        rscStream: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(pendingBoundary));
          },
        }),
        ssrManifest: { moduleLoading: null, moduleMap: {} },
        lateControl: new Promise(() => {}),
      });
      await html.cancel(reason);
      await sleep(20);
    } finally {
      spy.mockRestore();
    }
    return logged;
  };

  test("a document the server abandons as an abort logs no failed render", async () => {
    expect(await cancelPendingDocument(new DOMException("HEAD response does not consume body", "AbortError"))).toEqual(
      [],
    );
  });

  test("any other reason for cancelling a pending boundary is logged as a failed render", async () => {
    const logged = await cancelPendingDocument(new Error("boom"));

    expect(logged).toHaveLength(1);
    expect(logged[0]).toStartWith("[SSR] render failed path=/en/office: Error: boom");
  });
});

describe("SsrFromRscRenderer head", () => {
  test("preloads the bootstrap modules and the modules they import, and runs only the bootstrap ones", async () => {
    const flight = `0:["$","html",null,{"children":[["$","head","head",{}],["$","body","body",{"children":"page"}]]}]\n`;
    const stream = await new SsrFromRscRenderer().render({
      rscStream: textStream([{ text: flight }]),
      ssrManifest: { moduleLoading: null, moduleMap: {} },
      bootstrapModules: ["/_akan/rsc-client.js"],
      modulePreloads: ["/_akan/dict/en-abc.js"],
    });
    const html = await new Response(stream).text();
    const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));

    expect(head).toContain(
      '<link rel="modulepreload" href="/_akan/rsc-client.js"><link rel="modulepreload" href="/_akan/dict/en-abc.js">',
    );
    expect(head).toContain('"modules":["/_akan/rsc-client.js"]');
    expect(html).not.toContain('<script type="module"');
  });

  test("names the session cookie's kind only where the server runs in another mode than the page was built for", async () => {
    const { AKAN_PUBLIC_ENV, AKAN_PUBLIC_OPERATION_MODE } = process.env;
    const flight = `0:["$","html",null,{"children":[["$","head","head",{}],["$","body","body",{"children":"page"}]]}]\n`;
    const told: Record<string, string | undefined> = {};
    try {
      for (const [environment, mode] of [
        ["local", "cloud"],
        ["local", "edge"],
        ["debug", "local"],
        ["local", "local"],
        ["main", "cloud"],
        ["main", "edge"],
      ]) {
        Object.assign(process.env, { AKAN_PUBLIC_ENV: environment, AKAN_PUBLIC_OPERATION_MODE: mode });
        const stream = await new SsrFromRscRenderer().render({
          rscStream: textStream([{ text: flight }]),
          ssrManifest: { moduleLoading: null, moduleMap: {} },
          bootstrapModules: ["/_akan/rsc-client.js"],
        });
        const html = await new Response(stream).text();
        told[`${environment} in ${mode}`] = /"hostCookies":(true|false)/.exec(html)?.[1];
      }
    } finally {
      for (const [key, value] of Object.entries({ AKAN_PUBLIC_ENV, AKAN_PUBLIC_OPERATION_MODE }))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    expect(told).toEqual({
      "local in cloud": "true",
      "local in edge": "true",
      "debug in local": "false",
      "local in local": undefined,
      "main in cloud": undefined,
      "main in edge": undefined,
    });
  });
});

describe("SsrFromRscRenderer without the client", () => {
  const rows = [
    '0:["$","html",null,{"children":[["$","head","head",{}],["$","body","body",{"children":["$","$Sreact.suspense",null,{"fallback":"Loading","children":"$L1"}]}]]}]\n',
    '1:["$","p",null,{"children":"The terms"}]\n',
  ];
  const renderStatic = async (input: Partial<SsrFromRscInput> = {}) =>
    await new SsrFromRscRenderer().render({
      rscStream: textStream(rows.map((text) => ({ text, delayMs: 5 }))),
      ssrManifest: { moduleLoading: null, moduleMap: {} },
      bootstrapModules: ["/_akan/rsc-client.js"],
      modulePreloads: ["/_akan/dict/en-abc.js"],
      importmap: { react: "/_akan/vendor/react.js" },
      waitForAllReady: true,
      withoutClient: true,
      ...input,
    });

  test("sends the whole page as HTML, with no script, payload or preload", async () => {
    const html = await new Response(await renderStatic({ theme: "dark" })).text();

    expect(html).toBe(
      '<!DOCTYPE html><html data-theme="dark"><head></head><body><!--$--><p>The terms</p><!--/$--></body></html>',
    );
  });

  test("keeps the one script that follows the system's theme, and it starts no module", async () => {
    const html = await new Response(await renderStatic({ theme: "system" })).text();

    expect(html).toContain('"modules":[]');
    expect(html).toContain('"themeInit":1');
    expect(html).toContain(SsrInlineScripts.bootstrap);
    expect(html).not.toContain("/_akan/");
    expect(html).not.toContain(SsrInlineScripts.flushTag);
  });

  test("answers only once a late redirect is known, which no script could carry", async () => {
    const redirect = { type: "redirect", location: "/login", method: "replace", status: 307 } as const;
    let known = false;
    const lateControl = sleep(60).then(() => {
      known = true;
      return redirect;
    });
    await renderStatic({ lateControl });

    expect(known).toBe(true);
  });
});

describe("SsrFromRscRenderer output cut by bytes", () => {
  test("a character React's 4 KB output buffer cuts in two arrives whole", async () => {
    const text = "가".repeat(1300);
    for (let pad = 0; pad < 3; pad++) {
      const head = [["$", "meta", "pad", { name: "pad", content: "a".repeat(300 + pad) }]];
      const flight = `0:["$","html",null,{"children":[["$","head","head",{"children":${JSON.stringify(head)}}],["$","body","body",{"children":"${text}"}]]}]\n`;
      const stream = await new SsrFromRscRenderer().render({
        rscStream: streamOfChunks([encoder.encode(flight)]),
        ssrManifest: { moduleLoading: null, moduleMap: {} },
        bootstrapModules: ["/_akan/client/rsc.js"],
      });
      const html = await new Response(stream).text();

      expect(html).toContain(`<body>${text}`);
      expect(html).not.toContain("\uFFFD");
    }
  });
});

describe("SsrFromRscRenderer chunk preloads", () => {
  const renderHeadWithChunkPreloads = async (headChildren: unknown[]): Promise<string> => {
    const plan = new ModulePreloadPlan(
      {
        runtime: ["/_akan/client/rsc.js", "/_akan/client/chunks/react.js"],
        vendors: { "akanjs/store": ["/_akan/client/store.js", "/_akan/client/chunks/store-core.js"] },
        chunkVendors: { "/_akan/client/chunks/page.js": ["akanjs/store"] },
      },
      {
        "apps/demo/ui/Page.tsx#default": {
          id: "/_akan/client/page.js",
          chunks: [
            "/_akan/client/page.js",
            "/_akan/client/page.js",
            "/_akan/client/chunks/page.js",
            "/_akan/client/chunks/page.js",
          ],
          name: "default",
        },
        "apps/demo/ui/Other.tsx#default": {
          id: "/_akan/client/other.js",
          chunks: ["/_akan/client/other.js", "/_akan/client/other.js"],
          name: "default",
        },
      },
    );
    const flight = [
      `1:"/_akan/client/page.js"\n`,
      `2:"/_akan/client/chunks/page.js"\n`,
      `3:"/_akan/client/chunks/stale.js"\n`,
      `4:I["$1",["$1","$1","$2","$2","$3","$3"],"default"]\n`,
      `5:"/_akan/client/other.js"\n`,
      `0:["$","html",null,{"children":[["$","head","head",{"children":${JSON.stringify(headChildren)}}],["$","body","body",{"children":["$5"]}]]}]\n`,
    ].join("");
    const stream = await new SsrFromRscRenderer().render({
      rscStream: textStream([{ text: flight }]),
      ssrManifest: {
        moduleLoading: null,
        moduleMap: { "/_akan/client/page.js": { default: { id: "page", chunks: [], name: "default" } } },
      },
      bootstrapModules: ["/_akan/client/rsc.js"],
      modulePreloads: ["/_akan/dict/en-abc.js"],
      modulePreloadPlan: plan,
    });
    const html = await new Response(stream).text();
    return html.slice(html.indexOf("<head>"), html.indexOf("</head>") + "</head>".length);
  };
  const preloadedHrefs = (html: string): string[] =>
    [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(([, href]) => href);
  const chunkHrefs = [
    "/_akan/client/chunks/react.js",
    "/_akan/client/store.js",
    "/_akan/client/chunks/store-core.js",
    "/_akan/client/page.js",
    "/_akan/client/chunks/page.js",
  ];

  test("preloads the chunks the shell's import rows name, with the runtime and the vendors those chunks import", async () => {
    const head = await renderHeadWithChunkPreloads([]);

    expect(preloadedHrefs(head)).toEqual(["/_akan/client/rsc.js", "/_akan/dict/en-abc.js", ...chunkHrefs]);
  });

  test("asks for the page's chunks behind its stylesheet, at the end of a head that arrives in pieces", async () => {
    const stylesheet = '<link rel="stylesheet" href="/_akan/client/styles.css"/>';
    const head = await renderHeadWithChunkPreloads([
      ["$", "link", "css", { rel: "stylesheet", href: "/_akan/client/styles.css" }],
      ["$", "meta", "long", { name: "description", content: "akan ".repeat(4000) }],
    ]);
    const [beforeStylesheet, afterStylesheet] = head.split(stylesheet);

    expect(preloadedHrefs(beforeStylesheet)).toEqual(["/_akan/client/rsc.js", "/_akan/dict/en-abc.js"]);
    expect(preloadedHrefs(afterStylesheet)).toEqual(chunkHrefs);
    expect(beforeStylesheet).toContain(`content="${"akan ".repeat(4000)}"`);
    expect(head).toEndWith('<link rel="modulepreload" href="/_akan/client/chunks/page.js"></head>');
  });
});

describe("SsrFromRscRenderer request scope", () => {
  const expectOwnRequest = ({ alice, bob }: { alice: string[]; bob: string[] }) => {
    expect(alice).toEqual(["alice who=alice", "alice-use who=alice"]);
    expect(bob).toEqual(["bob who=bob", "bob-use who=bob"]);
  };

  test("renders a boundary resumed after the shell under its own request while another render is in flight", async () => {
    expectOwnRequest(await renderOverlappingVisitors());
  });

  test("leaves a read outside every request scope with no request while a render streams", async () => {
    const request = new Request("http://localhost/en/alice", {
      headers: { authorization: "Bearer alice", cookie: "who=alice" },
    });
    const html = textStream([{ text: "<html><head></head><body>" }, { text: "</body></html>", delayMs: 50 }]);
    const streamed = new Response(
      interleaveRscScriptsWithHtml(html, byteStream([]), { requestStore: createRequestStore(request) }),
    ).text();
    await sleep(10);

    expect(getRequestStore()).toBeUndefined();
    expect(headers().get("authorization")).toBeUndefined();
    await streamed;
  });

  test("keeps each request under React's production builds, where Flight wakes Fizz from its stream handler", async () => {
    const proc = Bun.spawn(["bun", "--no-env-file", path.join(import.meta.dir, "ssrRequestScope.fixture.ts")], {
      cwd: import.meta.dir,
      env: { ...process.env, NODE_ENV: "production" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(exitCode ? stderr : "").toBe("");
    expect(exitCode).toBe(0);
    expectOwnRequest(JSON.parse(stdout));
  }, 20_000);
});
