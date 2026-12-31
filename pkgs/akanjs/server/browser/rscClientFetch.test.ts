import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  AKAN_RSC_CURRENT_STATE_HEADER,
  AKAN_RSC_IMPORT_MAP_HEADER,
  AKAN_RSC_NOT_FOUND_HEADER,
  AKAN_RSC_PATCH_SEGMENT_PATH_HEADER,
  AKAN_RSC_PATCH_START_INDEX_HEADER,
  AKAN_RSC_PATCH_START_SEGMENT_HEADER,
  AKAN_RSC_PREFETCH_HEADER,
  AKAN_RSC_STATE_VERSION_HEADER,
  type AkanRouterStateV1,
  decodeAkanRouterState,
  encodeAkanRscPatchSegmentPath,
} from "../shared/routeState";
import { getRscPayloadStream, RSC_CONTENT_TYPE } from "../shared/rscHttp";
import { fetchRscNavigationResponse, fetchRscPrefetchResponse } from "./rscClientFetch";
import { makeRouterState } from "./rscNavigation.fixture";

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

beforeEach(() => {
  Object.defineProperty(globalThis, "window", {
    value: { location: { origin: "https://example.test" }, addEventListener: () => undefined },
    configurable: true,
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
});

describe("fetchRscNavigationResponse", () => {
  test("returns patch payloads with metadata for P10c-1a shadow validation", async () => {
    const currentRouterState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const requests: { url: string; headers: Headers }[] = [];
    let patchPayloadCancelled = false;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), headers: new Headers(init?.headers) });
      if (requests.length === 1) {
        return new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              patchPayloadCancelled = true;
            },
          }),
          {
            headers: {
              "X-Akan-Rsc-Partial": "patch",
              [AKAN_RSC_PATCH_START_INDEX_HEADER]: "2",
              [AKAN_RSC_PATCH_SEGMENT_PATH_HEADER]: encodeAkanRscPatchSegmentPath([
                "root:/:0",
                "layout:/docs:1",
                "page:/docs/api:2",
              ]),
              [AKAN_RSC_PATCH_START_SEGMENT_HEADER]: "page:/docs/api:2",
            },
          },
        );
      }
      throw new Error("unexpected full fallback retry");
    }) as typeof fetch;

    const result = await fetchRscNavigationResponse("https://example.test/docs/api", { currentRouterState });

    expect(result.type).toBe("patch");
    expect(patchPayloadCancelled).toBe(false);
    expect(requests).toHaveLength(1);
    expect(new URL(requests[0].url).searchParams.get("url")).toBe("https://example.test/docs/api");
    expect(requests[0].headers.get(AKAN_RSC_STATE_VERSION_HEADER)).toBe("1");
    expect(requests[0].headers.get(AKAN_RSC_CURRENT_STATE_HEADER)).toBeTruthy();
    if (result.type !== "patch") return;
    expect(result.patch).toEqual({
      patchStartIndex: 2,
      patchStartSegmentKey: "page:/docs/api:2",
      segmentPath: ["root:/:0", "layout:/docs:1", "page:/docs/api:2"],
    });
  });

  test("retries malformed patch responses without router state for full fallback", async () => {
    const currentRouterState = makeRouterState("https://example.test/docs/intro", "/docs/intro");
    const requests: { url: string; headers: Headers }[] = [];
    let malformedPatchCancelled = false;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), headers: new Headers(init?.headers) });
      if (requests.length === 1) {
        return new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              malformedPatchCancelled = true;
            },
          }),
          { headers: { "X-Akan-Rsc-Partial": "patch" } },
        );
      }
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
        { headers: { "Content-Type": RSC_CONTENT_TYPE } },
      );
    }) as typeof fetch;

    const result = await fetchRscNavigationResponse("https://example.test/docs/api", { currentRouterState });

    expect(result.type).toBe("response");
    expect(malformedPatchCancelled).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[0].headers.get(AKAN_RSC_STATE_VERSION_HEADER)).toBe("1");
    expect(requests[0].headers.get(AKAN_RSC_CURRENT_STATE_HEADER)).toBeTruthy();
    expect(requests[1].headers.get(AKAN_RSC_STATE_VERSION_HEADER)).toBeNull();
    expect(requests[1].headers.get(AKAN_RSC_CURRENT_STATE_HEADER)).toBeNull();
  });

  test("follows a replace redirect with a push while the navigation owns no entry yet", async () => {
    globalThis.fetch = (async () =>
      new Response(null, {
        headers: { "X-Akan-Redirect": "/signin", "X-Akan-Redirect-Method": "replace" },
      })) as unknown as typeof fetch;
    const followed: { href: string; replace?: boolean }[] = [];
    const navigate = (href: string, options?: { replace?: boolean }) => {
      followed.push({ href, replace: options?.replace });
    };

    await fetchRscNavigationResponse("https://example.test/private", {
      currentRouterState: null,
      navigate,
      replaceOnRedirect: () => false,
    });
    await fetchRscNavigationResponse("https://example.test/private", {
      currentRouterState: null,
      navigate,
      replaceOnRedirect: () => true,
    });

    expect(followed).toEqual([
      { href: "/signin", replace: false },
      { href: "/signin", replace: true },
    ]);
  });

  test("reports a 404 as not-found and never hands its body to the decoder", async () => {
    let bodyCancelled = false;
    globalThis.fetch = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("0:null\n"));
            controller.close();
          },
          cancel() {
            bodyCancelled = true;
          },
        }),
        { status: 404, headers: { "Content-Type": RSC_CONTENT_TYPE } },
      )) as unknown as typeof fetch;

    const result = await fetchRscNavigationResponse("https://example.test/nope", { currentRouterState: null });

    expect(result.type).toBe("not-found");
    expect(bodyCancelled).toBe(true);
  });

  test("hands a rendered not-found view to the decoder whole, even when it carries a patch decision", async () => {
    let bodyCancelled = false;
    const requests: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      requests.push(String(input));
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('0:"vault missing"\n'));
            controller.close();
          },
          cancel() {
            bodyCancelled = true;
          },
        }),
        {
          status: 404,
          headers: {
            "Content-Type": RSC_CONTENT_TYPE,
            [AKAN_RSC_NOT_FOUND_HEADER]: "view",
            "X-Akan-Rsc-Partial": "patch",
            [AKAN_RSC_PATCH_START_INDEX_HEADER]: "1",
            [AKAN_RSC_PATCH_SEGMENT_PATH_HEADER]: encodeAkanRscPatchSegmentPath(["root:/:0", "page:/vault:1"]),
            [AKAN_RSC_PATCH_START_SEGMENT_HEADER]: "page:/vault:1",
          },
        },
      );
    }) as unknown as typeof fetch;

    const result = await fetchRscNavigationResponse("https://example.test/vault", {
      currentRouterState: makeRouterState("https://example.test/docs/intro", "/docs/intro"),
    });

    expect(result).toMatchObject({ type: "response", notFound: true });
    expect(bodyCancelled).toBe(false);
    expect(requests).toHaveLength(1);
  });

  test("names its document's import map, router state or not, and hands back a refusal no decoder reads", async () => {
    const sent: (string | null)[] = [];
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get(AKAN_RSC_IMPORT_MAP_HEADER));
      return new Response("Conflict", { status: 409 });
    }) as typeof fetch;
    Object.assign(globalThis, { __AKAN_IMPORT_MAP_KEY__: "k1" });
    try {
      const result = await fetchRscNavigationResponse("https://example.test/docs", {
        currentRouterState: null,
      });

      expect(sent).toEqual(["k1"]);
      expect(result.type === "response" && getRscPayloadStream(result.response)).toBeNull();
    } finally {
      Reflect.deleteProperty(globalThis, "__AKAN_IMPORT_MAP_KEY__");
    }
  });

  test("names the layouts head its page rendered", async () => {
    const sent: (string | undefined)[] = [];
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(decodeAkanRouterState(new Headers(init?.headers).get(AKAN_RSC_CURRENT_STATE_HEADER))?.headKey);
      return new Response("Conflict", { status: 409 });
    }) as typeof fetch;
    const currentRouterState = {
      ...makeRouterState("https://example.test/docs/intro", "/docs/intro"),
      headKey: "k1",
    };
    await fetchRscNavigationResponse("https://example.test/docs", { currentRouterState });

    expect(sent).toEqual(["k1"]);
  });
});

describe("an overtaken RSC request", () => {
  const heldFetch = () => {
    const requests: { headers: Headers; signal: AbortSignal; answer: (response: Response) => void }[] = [];
    globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init?.signal as AbortSignal;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        requests.push({ headers: new Headers(init?.headers), signal, answer: resolve });
      })) as unknown as typeof fetch;
    return requests;
  };
  const sessionAnswer = () =>
    new Response('0:"page"\n', {
      headers: { "Content-Type": RSC_CONTENT_TYPE, "Set-Cookie": "session=rotated; Path=/; HttpOnly" },
    });

  test("keeps its request open until the headers that may rotate the session are in, then cuts it", async () => {
    const requests = heldFetch();
    const navigation = new AbortController();
    const pending = fetchRscNavigationResponse("https://example.test/next", {
      currentRouterState: null,
      signal: navigation.signal,
    });

    navigation.abort();
    await Promise.resolve();
    expect(requests[0]?.signal.aborted).toBe(false);
    requests[0]?.answer(sessionAnswer());

    await expect(pending).rejects.toThrow();
    expect(requests[0]?.signal.aborted).toBe(true);
  });

  test("sends nothing for a navigation overtaken before it asked", async () => {
    const requests = heldFetch();
    const navigation = new AbortController();
    navigation.abort();

    await expect(
      fetchRscNavigationResponse("https://example.test/next", { currentRouterState: null, signal: navigation.signal }),
    ).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });

  test("names a prefetch to the server, and holds it open for its headers the same way", async () => {
    const requests = heldFetch();
    const prefetch = new AbortController();
    const pending = fetchRscPrefetchResponse("https://example.test/next", prefetch.signal);

    prefetch.abort();
    await Promise.resolve();
    expect(requests[0]?.headers.get(AKAN_RSC_PREFETCH_HEADER)).toBe("1");
    expect(requests[0]?.signal.aborted).toBe(false);
    requests[0]?.answer(sessionAnswer());

    await expect(pending).rejects.toThrow();
    expect(requests[0]?.signal.aborted).toBe(true);
  });
});

describe("fetchRscPrefetchResponse", () => {
  test("names the page on screen, its layouts head included", async () => {
    const fetchOf = globalThis.fetch;
    const sent: (AkanRouterStateV1 | null)[] = [];
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(decodeAkanRouterState(new Headers(init?.headers).get(AKAN_RSC_CURRENT_STATE_HEADER)));
      return new Response("0:null\n", { headers: { "Content-Type": RSC_CONTENT_TYPE } });
    }) as typeof fetch;
    const currentRouterState = { ...makeRouterState("https://example.test/docs/intro", "/docs/intro"), headKey: "k1" };
    try {
      await fetchRscPrefetchResponse("https://example.test/docs/api", new AbortController().signal, currentRouterState);

      expect(sent).toEqual([currentRouterState]);
    } finally {
      globalThis.fetch = fetchOf;
    }
  });
});

test("the page's own bundle is told of each answer once its cookies are in", async () => {
  const told: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    told.push(`asked ${new URL(String(input)).searchParams.get("url")}`);
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  globalThis.__AKAN_PAGE_ANSWERED__ = () => void told.push("answered");
  try {
    await fetchRscNavigationResponse("/en/a", { currentRouterState: null });
    await fetchRscPrefetchResponse("/en/b", new AbortController().signal);
  } finally {
    globalThis.__AKAN_PAGE_ANSWERED__ = undefined;
  }
  expect(told).toEqual(["asked /en/a", "answered", "asked /en/b", "answered"]);
});

test("the page's own bundle is told who asked for the page that is to be shown, and of no other", async () => {
  const told: unknown[] = [];
  const asker = { people: "mina", signOuts: 0, isFormers: () => false };
  const left = new AbortController();
  globalThis.fetch = (async (input: string | URL | Request) => {
    if (String(input).includes("left")) left.abort(new DOMException("left", "AbortError"));
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  globalThis.__AKAN_PAGE_ASKED__ = () => asker;
  globalThis.__AKAN_PAGE_ANSWERED__ = (by) => void told.push(by);
  try {
    await fetchRscNavigationResponse("/en/a", { currentRouterState: null });
    await fetchRscPrefetchResponse("/en/b", new AbortController().signal);
    const leaving = fetchRscNavigationResponse("/en/left", { currentRouterState: null, signal: left.signal });
    await expect(leaving).rejects.toThrow("left");
  } finally {
    globalThis.__AKAN_PAGE_ASKED__ = undefined;
    globalThis.__AKAN_PAGE_ANSWERED__ = undefined;
  }
  expect(told).toEqual([asker, undefined, undefined]);
});
