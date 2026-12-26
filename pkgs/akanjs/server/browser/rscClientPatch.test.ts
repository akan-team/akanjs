import { afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { readRscRoutePatch, subscribeRscRoutePatch } from "../../client/rscRoutePatch";
import { joinBytes, rowShapedText, streamOfChunks, textRow } from "../shared/flightRows.fixture";
import {
  AKAN_RSC_RESPONSE_STATE_HEADER,
  type AkanHeadSnapshotV1,
  type AkanRouterStateV1,
  encodeAkanRouterState,
} from "../shared/routeState";
import { RSC_CONTENT_TYPE } from "../shared/rscHttp";
import {
  commitRscPatch,
  type RscPatchedResult,
  validateRscPatchForGuardedCommit,
  validateRscSegmentPatch,
} from "./rscClientPatch";
import { makePatch, makeRouterState, makeTreeOf } from "./rscNavigation.fixture";

//? RSDW's browser client reads `__webpack_require__.u` as its module loads.
Object.assign(globalThis, { __webpack_require__: Object.assign(() => ({}), { u: () => "" }) });
const { createFromReadableStream } = await import("react-server-dom-webpack/client.browser");

function makeHeadSnapshot(title = "API"): AkanHeadSnapshotV1 {
  return { version: 1, nodes: [{ tag: "title", text: title }] };
}

function textStream(value: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(value));
      controller.close();
    },
  });
}

const patchResponse = (body: string, targetState: AkanRouterStateV1) =>
  new Response(textStream(body), {
    headers: { "Content-Type": RSC_CONTENT_TYPE, [AKAN_RSC_RESPONSE_STATE_HEADER]: encodeAkanRouterState(targetState) },
  });

describe("rscClient patch fallback flow", () => {
  test("decodes a patch response, validates the segment patch, and requests full fallback", async () => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const currentTree = makeTreeOf(currentState, "intro");
    const response = patchResponse("patch flight", targetState);
    let decodedPatchPayload = "";

    const result = await validateRscSegmentPatch({
      href: targetState.href,
      response,
      patch: makePatch("/docs/api"),
      currentTree,
      navId: 7,
      getCurrentNavId: () => 7,
      createThenable: (rows) =>
        new Response(rows()).text().then((text) => {
          decodedPatchPayload = text;
          return "api";
        }),
    });

    expect(decodedPatchPayload).toBe("patch flight");
    expect(result.status).toBe("patched");
    if (result.status !== "patched") return;
    expect(result.patchedNode.segment.key).toBe("page:/docs/api:2");
    expect(result.outletKey).toBe("slot:layout:/docs:1:2");
    await expect(result.patchedNode.thenable).resolves.toBe("api");
  });

  test("still requests full fallback when patch decode fails", async () => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const currentTree = makeTreeOf(currentState, "intro");
    const response = patchResponse("bad patch flight", targetState);

    const result = await validateRscSegmentPatch({
      href: targetState.href,
      response,
      patch: makePatch("/docs/api"),
      currentTree,
      createThenable: () => Promise.reject(new Error("decode failed")),
    });

    expect(result).toEqual({ status: "rejected", reason: "decode-error" });
  });

  test("accepts guarded patch commits when metadata is head-safe", async () => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const currentTree = makeTreeOf(currentState, "intro");
    const response = patchResponse("patch flight", targetState);
    const result = await validateRscPatchForGuardedCommit({
      href: targetState.href,
      response,
      patch: { ...makePatch("/docs/api"), headSafe: true, headSnapshot: makeHeadSnapshot() },
      currentTree,
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });

    expect(result.status).toBe("patched");
    if (result.status !== "patched") return;
    expect(result.patchedNode.segment.key).toBe("page:/docs/api:2");
    expect(result.outletKey).toBe("slot:layout:/docs:1:2");
    expect(result.headSnapshot).toEqual(makeHeadSnapshot());
    await expect(result.patchedNode.thenable).resolves.toBe("api");
  });

  test("accepts guarded same-route searchParams patch commits", async () => {
    const currentState = makeRouterState("https://example.test/docs?page=1", "/docs");
    const targetState = makeRouterState("https://example.test/docs?page=2", "/docs");
    const currentTree = makeTreeOf(currentState, "page 1");
    const response = patchResponse("patch flight", targetState);
    const result = await validateRscPatchForGuardedCommit({
      href: targetState.href,
      response,
      patch: { ...makePatch("/docs"), headSafe: true, headSnapshot: makeHeadSnapshot("Docs page 2") },
      currentTree,
      createThenable: (rows) => new Response(rows()).text().then(() => "page 2"),
    });

    expect(result.status).toBe("patched");
    if (result.status !== "patched") return;
    expect(result.patchedNode.segment.key).toBe("page:/docs:2");
    expect(result.patchedNode.href).toBe("https://example.test/docs?page=2");
    expect(result.outletKey).toBe("slot:layout:/docs:1:2");
    expect(result.headSnapshot).toEqual(makeHeadSnapshot("Docs page 2"));
    await expect(result.patchedNode.thenable).resolves.toBe("page 2");
  });

  test("rejects guarded patch commits without explicit head safety", async () => {
    let decodedPatchPayload = "";
    const result = await validateRscPatchForGuardedCommit({
      href: "https://example.test/docs/api",
      response: new Response(textStream("patch flight"), { headers: { "Content-Type": RSC_CONTENT_TYPE } }),
      patch: makePatch("/docs/api"),
      currentTree: null,
      createThenable: (rows) =>
        new Response(rows()).text().then((text) => {
          decodedPatchPayload = text;
          return "api";
        }),
    });

    expect(decodedPatchPayload).toBe("patch flight");
    expect(result).toEqual({ status: "rejected", reason: "head-unsafe" });
  });

  test("rejects guarded patch commits without a valid head snapshot", async () => {
    const missingResult = await validateRscPatchForGuardedCommit({
      href: "https://example.test/docs/api",
      response: new Response(textStream("patch flight"), { headers: { "Content-Type": RSC_CONTENT_TYPE } }),
      patch: { ...makePatch("/docs/api"), headSafe: true },
      currentTree: null,
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });
    const invalidResult = await validateRscPatchForGuardedCommit({
      href: "https://example.test/docs/api",
      response: new Response(textStream("patch flight"), { headers: { "Content-Type": RSC_CONTENT_TYPE } }),
      patch: { ...makePatch("/docs/api"), headSafe: true, headSnapshotFailure: "head-invalid" },
      currentTree: null,
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });

    expect(missingResult).toEqual({ status: "rejected", reason: "head-missing" });
    expect(invalidResult).toEqual({ status: "rejected", reason: "head-invalid" });
  });

  test("rejects patch payloads that contain redirect or error rows", async () => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const currentTree = makeTreeOf(currentState, "intro");

    const redirectResult = await validateRscPatchForGuardedCommit({
      href: targetState.href,
      response: patchResponse('a:E{"digest":"AKAN_REDIRECT;push;307;%2Flogin","name":"Error"}\n', targetState),
      patch: { ...makePatch("/docs/api"), headSafe: true, headSnapshot: makeHeadSnapshot() },
      currentTree,
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });
    const errorResult = await validateRscPatchForGuardedCommit({
      href: targetState.href,
      response: patchResponse('b:E{"digest":"AKAN_RENDER_ERROR","name":"Error","message":"Boom"}\n', targetState),
      patch: { ...makePatch("/docs/api"), headSafe: true, headSnapshot: makeHeadSnapshot() },
      currentTree,
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });

    expect(redirectResult).toEqual({ status: "rejected", reason: "redirect-in-patch" });
    expect(errorResult).toEqual({ status: "rejected", reason: "error-in-patch" });
  });

  test.each([
    ["redirect", "redirect-in-patch" as const, { digest: "AKAN_REDIRECT;push;307;%2Flogin", name: "Error" }],
    ["error", "error-in-patch" as const, { digest: "AKAN_RENDER_ERROR", name: "Error", message: "Boom" }],
  ])("rejects a patch whose %s row comes in a chunk after its root row's", async (_, reason, error) => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const chunks = ['0:["$","main",null,{"children":"$L1"}]\n', `1:E${JSON.stringify(error)}\n`];

    const result = await validateRscPatchForGuardedCommit({
      href: targetState.href,
      response: new Response(streamOfChunks(chunks.map((rows) => new TextEncoder().encode(rows))), {
        headers: patchResponse("", targetState).headers,
      }),
      patch: { ...makePatch("/docs/api"), headSafe: true, headSnapshot: makeHeadSnapshot() },
      currentTree: makeTreeOf(currentState, "intro"),
      createThenable: (rows) => createFromReadableStream(rows()),
    });

    expect(result).toEqual({ status: "rejected", reason });
  });

  test("keeps a patch whose stream carries React's dev-only error row with an empty digest", async () => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const debugRow = { digest: "", name: "Error", message: "caught", stack: [], env: "Server", owner: null };

    const result = await validateRscSegmentPatch({
      href: targetState.href,
      response: patchResponse(`0:"api"\n1:E${JSON.stringify(debugRow)}\n`, targetState),
      patch: makePatch("/docs/api"),
      currentTree: makeTreeOf(currentState, "intro"),
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });

    expect(result.status).toBe("patched");
  });

  test("keeps a patch whose long text holds lines shaped like redirect or error rows", async () => {
    const currentState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const body = new TextDecoder().decode(joinBytes(textRow("1", rowShapedText), '0:"$1"\n'));

    const result = await validateRscSegmentPatch({
      href: targetState.href,
      response: patchResponse(body, targetState),
      patch: makePatch("/docs/api"),
      currentTree: makeTreeOf(currentState, "intro"),
      createThenable: (rows) => new Response(rows()).text().then(() => "api"),
    });

    expect(result.status).toBe("patched");
  });
});

describe("a patch laid on the screen", () => {
  const outletKey = "slot:layout:/docs:1:2";
  const store = () => globalThis.__AKAN_RSC_SEGMENT_OUTLET_STORE__;
  const mountOutlet = () => {
    globalThis.__AKAN_RSC_SEGMENT_OUTLET_STORE__ = {
      entries: new Map(),
      listeners: new Map([[outletKey, new Set([() => {}])]]),
      drawn: new Map(),
      drawWaiters: new WeakMap(),
    };
  };
  const patchOf = async (): Promise<RscPatchedResult<Promise<ReactNode>>> => {
    const targetState = makeRouterState("https://example.test/docs/api", "/docs/api");
    const patch = { ...makePatch("/docs/api"), headSafe: true, headSnapshot: makeHeadSnapshot() };
    const result = await validateRscPatchForGuardedCommit<Promise<ReactNode>>({
      href: targetState.href,
      response: patchResponse("patch flight", targetState),
      patch,
      currentTree: makeTreeOf<ReactNode>(makeRouterState("https://example.test/docs/intro", "/docs/intro"), "intro"),
      createThenable: (rows) => new Response(rows()).text(),
    });
    if (result.status !== "patched") throw new Error(result.reason);
    return { ...result, type: "patched", patch };
  };
  const lay = (patch: RscPatchedResult<Promise<ReactNode>>, layBase?: () => void) => {
    const done: string[] = [];
    const layBaseToo = () => {
      done.push("base");
      layBase?.();
    };
    const isLaid = commitRscPatch("/docs/api", patch, {
      layBase: layBase && layBaseToo,
      onCommitted: () => done.push("committed"),
      onLateControl: () => undefined,
    });
    return { isLaid, done };
  };

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "__AKAN_RSC_SEGMENT_OUTLET_STORE__");
    Reflect.deleteProperty(globalThis, "__AKAN_RSC_ROUTE_PATCH__");
  });

  test("hands its body to the outlet and its head to the route head", async () => {
    mountOutlet();
    subscribeRscRoutePatch(() => undefined, { head: true });
    const patch = await patchOf();

    expect(lay(patch)).toEqual({ isLaid: true, done: ["committed"] });
    expect(store()?.entries.get(outletKey)).toBe(patch.patchedNode.thenable);
    expect(readRscRoutePatch()).toEqual({ href: "/docs/api", head: makeHeadSnapshot() });
  });

  test("is refused, writing nothing, where the page on screen has no outlet or no route head for it", async () => {
    const patch = await patchOf();
    const unmountHead = subscribeRscRoutePatch(() => undefined, { head: true });
    expect(lay(patch)).toEqual({ isLaid: false, done: [] });
    unmountHead();
    mountOutlet();
    expect(lay(patch)).toEqual({ isLaid: false, done: [] });
    expect(store()?.entries.size).toBe(0);
    expect(readRscRoutePatch()).toBeNull();
  });

  test("brings the outlet and the route head with the page it goes under", async () => {
    const patch = await patchOf();
    expect(lay(patch, mountOutlet)).toEqual({ isLaid: true, done: ["base", "committed"] });
    expect(store()?.entries.get(outletKey)).toBe(patch.patchedNode.thenable);
    expect(readRscRoutePatch()?.href).toBe("/docs/api");
  });
});
