import "../test/registerDom";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { markAnswered, quietAnswered } from "../common/answeredFailure";
import { ClientErrorSession } from "./clientErrorSession";
import { pageErrorReporter } from "./pageErrorReporter";

const pageId = "0af7651916cd43dd8448eb211c80319c";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const posted: RequestInit[] = [];
const spies: { mockRestore: () => void }[] = [];

const listeners: [string, EventListenerOrEventListenerObject][] = [];
//? What the server says to a body without an id it takes.
let answer = () => new Response(null, { status: 204 });
let taken: string[] = [];

const openPage = (serverTiming: { name: string; description: string }[]) => {
  const add = window.addEventListener.bind(window);
  spies.push(
    spyOn(performance, "getEntriesByType").mockImplementation(((type: string) =>
      type === "navigation" ? [{ serverTiming }] : []) as unknown as typeof performance.getEntriesByType),
    spyOn(globalThis, "fetch").mockImplementation((async (_url: unknown, init?: RequestInit) => {
      posted.push(init ?? {});
      const { requestId } = JSON.parse(String(init?.body)) as { requestId?: string };
      return requestId && taken.includes(requestId) ? new Response(null, { status: 204 }) : answer();
    }) as typeof fetch),
    spyOn(window, "addEventListener").mockImplementation(((heard: string, listener: EventListener) => {
      listeners.push([heard, listener]);
      add(heard, listener);
    }) as typeof window.addEventListener),
  );
};
const bodies = () => posted.map(({ body }) => JSON.parse(String(body)) as Record<string, unknown>);

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  for (const [type, listener] of listeners.splice(0)) window.removeEventListener(type, listener);
  posted.length = 0;
  answer = () => new Response(null, { status: 204 });
  taken = [];
});

describe("pageErrorReporter", () => {
  test("on a page the server named no request id, hears nothing and sends nothing", async () => {
    openPage([{ name: "total", description: "" }]);
    expect(pageErrorReporter(() => "/orders")).toBeNull();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("ignored") }));
    await sleep(20);

    expect(listeners).toEqual([]);
    expect(posted).toEqual([]);
  });

  test("sends each error once, with the page's request id and route, without cookies, at most five at once", async () => {
    openPage([{ name: "akan-report", description: pageId }]);
    const report = pageErrorReporter(() => "/:lang/orders/:orderId");
    const failure = new TypeError("price was undefined");
    report?.(failure, "uncaught");
    report?.(failure, "uncaught");
    window.dispatchEvent(new ErrorEvent("error", { error: failure }));
    window.dispatchEvent(new ErrorEvent("error", { error: new RangeError("page out of range") }));
    await sleep(50);

    expect(bodies()).toEqual([
      {
        requestId: pageId,
        routeId: "/:lang/orders/:orderId",
        kind: "uncaught",
        name: "TypeError",
        message: "price was undefined",
        digest: null,
        stack: failure.stack,
      },
      expect.objectContaining({ kind: "error", name: "RangeError", message: "page out of range" }),
    ]);
    expect(posted[0]).toMatchObject({ method: "POST", keepalive: true, credentials: "omit" });

    for (let i = 0; i < 6; i += 1) report?.(new Error(`render failed ${i}`), "caught");
    await sleep(20);
    expect(posted).toHaveLength(5);
  });

  test("leaves a route control and a server error the page streamed to the server, which reported it", async () => {
    openPage([{ name: "akan-report", description: pageId }]);
    const report = pageErrorReporter(() => null);
    report?.(Object.assign(new Error("not found"), { digest: "AKAN_NOT_FOUND" }), "caught");
    report?.(Object.assign(new Error("render failed"), { digest: "a1b2c3d4" }), "uncaught");
    report?.(Object.assign(new Error("hydration fell back"), { digest: "a1b2c3d4" }), "recoverable");
    await sleep(50);

    expect(bodies().map(({ kind, digest }) => [kind, digest])).toEqual([["recoverable", "a1b2c3d4"]]);
  });

  test("sends no failure an action told its user of, though the page listened before any action failed", async () => {
    openPage([{ name: "akan-report", description: pageId }]);
    quietAnswered();
    pageErrorReporter(() => "/orders");
    const told = Object.assign(new Error("wrongPassword"), { error: "user.error.wrongPassword" });
    markAnswered(told);
    const reject = (reason: unknown) => {
      const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect([reject(told), reject(new RangeError("a bug"))]).toEqual([true, false]);
    await sleep(50);
    expect([...new Set(bodies().map(({ message }) => message))]).toEqual(["a bug"]);
  });

  test("sends a message and a stack without their query strings, email addresses and credentials", async () => {
    openPage([{ name: "akan-report", description: pageId }]);
    const report = pageErrorReporter(() => null);
    const failure = new Error("no cart for ada@example.com at /en/cart?token=s3cret with Bearer abc.def");
    failure.stack = "Error: no cart\n    at Cart (http://shop.test/en/cart?token=s3cret:3:15)";
    report?.(failure, "uncaught");
    await sleep(50);

    expect(bodies()[0]).toMatchObject({
      message: "no cart for [email] at /en/cart with Bearer [redacted]",
      stack: "Error: no cart\n    at Cart (http://shop.test/en/cart:3:15)",
    });
  });

  test("cuts a stack that would carry the report past what the server reads", async () => {
    openPage([{ name: "akan-report", description: pageId }]);
    const report = pageErrorReporter(() => null);
    const failure = new Error("주문 합계를 계산하지 못했습니다".repeat(30));
    failure.stack = `Error: ${"한".repeat(3_000)}`;
    report?.(failure, "uncaught");
    await sleep(50);

    expect(posted).toHaveLength(1);
    expect(new TextEncoder().encode(String(posted[0]?.body)).byteLength).toBeLessThanOrEqual(8_192);
    expect(String(bodies()[0]?.stack).length).toBe(1_000);
  });

  describe("on a page open for long", () => {
    const { windowMs } = ClientErrorSession;
    const nextId = "4bf92f3577b34da6a3ce929d0e0e4736.AAAAAAAAAAAAAAAAAAAAAA";
    const sent = () => bodies().map(({ requestId, message }) => [requestId, message]);
    const movedClock = () => {
      const openedAt = Date.now();
      const clock = spyOn(Date, "now").mockReturnValue(openedAt);
      spies.push(clock);
      return (ms: number) => void clock.mockReturnValue(openedAt + ms);
    };
    const failing = (report: ReturnType<typeof pageErrorReporter>) => async (from: string) => {
      for (let i = 0; i < 40; i += 1) report?.(new Error(`${from} ${i}`), "error");
      await sleep(50);
    };

    test("sends five errors more each half hour, with an id its server gives it for that half hour", async () => {
      openPage([{ name: "akan-report", description: pageId }]);
      taken = [pageId, nextId];
      answer = () => new Response(nextId, { status: 200 });
      const at = movedClock();
      const fail = failing(pageErrorReporter(() => "/:lang/board"));
      await fail("morning");
      at(windowMs - 1);
      await fail("the same half hour");
      expect(sent()).toEqual([0, 1, 2, 3, 4].map((i) => [pageId, `morning ${i}`]));

      at(10 * 60 * 60_000);
      await fail("evening");
      at(10 * 60 * 60_000 + windowMs - 1);
      await fail("that half hour");
      expect(sent().slice(5)).toEqual([
        [undefined, undefined],
        ...[0, 1, 2, 3, 4].map((i) => [nextId, `evening ${i}`]),
      ]);
      expect(posted[5]).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store" });
    });

    test("sends an error again with the id its server answers with, once, when it takes the page's no longer", async () => {
      openPage([{ name: "akan-report", description: pageId }]);
      taken = [nextId];
      answer = () => new Response(nextId, { status: 200 });
      const report = pageErrorReporter(() => null);
      report?.(new Error("after a restart"), "error");
      await sleep(50);
      report?.(new Error("and later"), "error");
      await sleep(20);
      expect(sent()).toEqual([
        [pageId, "after a restart"],
        [nextId, "after a restart"],
        [nextId, "and later"],
      ]);

      taken = [];
      report?.(new Error("on a replica with a key of its own"), "error");
      await sleep(20);
      expect(sent()).toHaveLength(5);
    });

    test("says again once a half hour what still happens", async () => {
      openPage([{ name: "akan-report", description: pageId }]);
      taken = [pageId, nextId];
      answer = () => new Response(nextId, { status: 200 });
      const at = movedClock();
      const report = pageErrorReporter(() => "/:lang/board");
      for (let minute = 0; minute < 120; minute += 1) {
        at(minute * 60_000);
        report?.(new Error("feed is not iterable"), "rejection");
        await sleep(1);
      }
      await sleep(20);
      const told = sent().filter(([requestId]) => requestId);
      expect(told.map(([requestId]) => requestId)).toEqual([pageId, nextId, nextId, nextId]);
    });

    test("sends nothing when the server gives no id, and leaves it alone for the next half hour", async () => {
      openPage([{ name: "akan-report", description: pageId }]);
      const at = movedClock();
      const fail = failing(pageErrorReporter(() => null));
      await fail("before");
      at(windowMs);
      await fail("refused");
      expect(sent().slice(5)).toEqual([[undefined, undefined]]);

      taken = [nextId];
      answer = () => new Response(nextId, { status: 200 });
      at(2 * windowMs);
      await fail("later");
      expect(sent().slice(6, 8)).toEqual([
        [undefined, undefined],
        [nextId, "later 0"],
      ]);
    });

    test("asks nothing for an error the server reported itself", async () => {
      openPage([{ name: "akan-report", description: pageId }]);
      const at = movedClock();
      const report = pageErrorReporter(() => null);
      report?.(new Error("first"), "error");
      await sleep(50);
      at(windowMs);
      report?.(Object.assign(new Error("render failed"), { digest: "a1b2c3d4" }), "caught");
      await sleep(20);
      expect(sent()).toEqual([[pageId, "first"]]);
    });
  });
});
