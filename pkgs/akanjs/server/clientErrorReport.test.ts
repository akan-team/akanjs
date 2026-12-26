import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ClientErrorSession } from "../client/clientErrorSession";
import { BrowserError } from "../signal/browserError";
import { type ErrorReportContext, ErrorReporting } from "../signal/errorReporting";
import { RequestTrace } from "../signal/requestTrace";
import { SignalContext } from "../signal/signalContext";
import { AkanOption } from "./akanOption";
import { ClientErrorReport } from "./clientErrorReport";
import { ClientReportId } from "./clientReportId";
import { DevSurfacePolicy } from "./routing/devSurfacePolicy";
import { WebRouteContext } from "./web/webRouteContext";

const pageId = "0af7651916cd43dd8448eb211c80319c";
const otherPageId = "4bf92f3577b34da6a3ce929d0e0e4736";
const report = {
  requestId: ClientReportId.sign(pageId),
  routeId: "/:lang/orders/:orderId",
  kind: "uncaught",
  name: "TypeError",
  message: "price was undefined",
  stack: "TypeError: price was undefined\n    at OrderTotal (http://shop.test/_akan/client/orders-a1.js:3:15)",
  digest: null,
};
const addresses = new WeakMap<Request, string>();
const post = (
  body: unknown = report,
  { address = "198.51.100.7", headers = {} }: { address?: string; headers?: Record<string, string> } = {},
) => {
  const req = new Request(`http://shop.test${ClientErrorReport.path}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "text/plain;charset=UTF-8",
      origin: "http://shop.test",
      "sec-fetch-site": "same-origin",
      "user-agent": "Mozilla/5.0 (Macintosh) Safari/605.1.15",
      ...headers,
    },
  });
  addresses.set(req, address);
  return req;
};
const answerOf = async (req: Request) => {
  const res = await ClientErrorReport.handle(req);
  return { status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers) };
};
const constantAnswer = { status: 204, body: "", headers: { "cache-control": "no-store" } };

let reported: [Error, ErrorReportContext][] = [];
const savedBuildId = process.env.AKAN_BUILD_ID;
beforeEach(() => {
  reported = [];
  ErrorReporting.use((error, context) => void reported.push([error, context]));
  SignalContext.setHttpPeerResolver((req) => ({ address: addresses.get(req) ?? "192.0.2.1", port: 1 }));
  process.env.AKAN_BUILD_ID = "build-7";
});
afterEach(() => {
  ErrorReporting.use(null);
  ClientErrorReport.configure(false);
  SignalContext.setHttpPeerResolver(null);
  if (savedBuildId === undefined) delete process.env.AKAN_BUILD_ID;
  else process.env.AKAN_BUILD_ID = savedBuildId;
});

describe("ClientErrorReport route", () => {
  test("is registered only once an app turns it on, on a path the production route list allows", () => {
    expect(ClientErrorReport.routes()).toEqual({});
    expect(new AkanOption().getClientReport()).toBeUndefined();

    ClientErrorReport.configure(new AkanOption().setClientReport().getClientReport() ?? false);
    const routes = ClientErrorReport.routes() ?? {};
    expect(Object.keys(routes)).toEqual(["/_akan/client-report"]);
    expect(() => DevSurfacePolicy.checkReserved("A test", Object.entries(routes))).not.toThrow();
  });

  test("hands the reporter a browser error carrying the page view's request id, scrubbed, as data", async () => {
    ClientErrorReport.configure(true);
    const emitted = spyOn((await import("akanjs/common")).Logger, "emit").mockImplementation(() => undefined);
    try {
      const answer = await answerOf(
        post({
          ...report,
          message: "price was \u001b[31mundefined\u001b[0m\nfor order 7",
          stack: `${report.stack}\n    at http://shop.test/en/orders/7?token=s3cret#pay:12:4`,
          digest: "a1b2c3d4",
        }),
      );
      await ErrorReporting.flush();

      expect(answer).toEqual(constantAnswer);
      expect(reported).toHaveLength(1);
      const [error, context] = reported[0] ?? [];
      expect(error).toBeInstanceOf(BrowserError);
      expect((error as BrowserError).data).toEqual({
        kind: "uncaught",
        name: "TypeError",
        message: "price was undefined\\nfor order 7",
        stack: `${report.stack}\n    at http://shop.test/en/orders/7:12:4`,
        routeId: "/:lang/orders/:orderId",
        digest: "a1b2c3d4",
        buildId: "build-7",
        userAgent: "Mozilla/5.0 (Macintosh) Safari/605.1.15",
        shell: null,
      });
      expect((error as Error).message).toBe("TypeError: price was undefined\\nfor order 7");
      expect(context).toEqual({
        source: "client",
        traceId: pageId,
        endpoint: null,
        routeId: "/:lang/orders/:orderId",
        accountId: null,
        digest: "a1b2c3d4",
      });
      expect(String(emitted.mock.calls[0]?.[0].message)).not.toContain("\u001b");
    } finally {
      emitted.mockRestore();
    }
  });

  test("hands the reporter no query string, email address, credential or reordering character a report carried", async () => {
    ClientErrorReport.configure(true);
    const emitted = spyOn((await import("akanjs/common")).Logger, "emit").mockImplementation(() => undefined);
    try {
      await answerOf(
        post({
          ...report,
          name: "CartError\u202e",
          message: "no cart for ada@example.com at /en/cart?token=s3cret with Bearer abc.def-123",
          stack:
            "CartError: no cart\n    at Cart (/en/cart?token=s3cret:3:15)\n    eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhY2NvdW50LTcifQ.c2ln",
        }),
      );
      await ErrorReporting.flush();

      expect(reported[0]?.[0]).toMatchObject({
        data: {
          name: "CartError",
          message: "no cart for [email] at /en/cart with Bearer [redacted]",
          stack: "CartError: no cart\n    at Cart (/en/cart:3:15)\n    [redacted]",
        },
      });
      expect(String(emitted.mock.calls[0]?.[0].message)).toBe(
        "Browser error (uncaught) on /:lang/orders/:orderId: CartError: no cart for [email] at /en/cart with Bearer [redacted]",
      );
    } finally {
      emitted.mockRestore();
    }
  });

  test("answers a cross-site, malformed or oversized report with the same 204 and reports none of them", async () => {
    ClientErrorReport.configure({ perAddress: 100 });
    const chunked = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 3; i += 1) controller.enqueue(new Uint8Array(4_000).fill(32));
        controller.close();
      },
    });
    const refused = [
      post(report, { headers: { "sec-fetch-site": "cross-site", origin: "https://elsewhere.test" } }),
      post(report, { headers: { "sec-fetch-site": "same-site", origin: "http://admin.shop.test" } }),
      post(report, { headers: { "sec-fetch-site": "", origin: "https://elsewhere.test" } }),
      post(report, { headers: { origin: "null" } }),
      new Request(`http://shop.test${ClientErrorReport.path}`, { method: "POST", body: JSON.stringify(report) }),
      new Request(`http://shop.test${ClientErrorReport.path}`, { headers: { "sec-fetch-site": "same-origin" } }),
      post(report, { headers: { "content-type": "application/x-www-form-urlencoded" } }),
      post({ ...report, message: "x".repeat(9_000) }),
      new Request(`http://shop.test${ClientErrorReport.path}`, {
        method: "POST",
        body: chunked,
        headers: { "content-type": "text/plain", origin: "http://shop.test", "sec-fetch-site": "same-origin" },
      }),
      post("{not json"),
      post({ ...report, requestId: "not-a-request-id" }),
      post({ ...report, requestId: pageId }),
      post({ ...report, requestId: `${pageId}.${"A".repeat(22)}` }),
      post({ ...report, requestId: `${otherPageId}.${report.requestId.split(".")[1]}` }),
      post({ ...report, requestId: ClientReportId.sign(pageId, Date.now() - 2 * ClientReportId.bucketMs) }),
      post({ ...report, kind: "warning" }),
    ];
    for (const req of refused) expect(await answerOf(req)).toEqual(constantAnswer);
    await ErrorReporting.flush();
    expect(reported).toEqual([]);
  });

  test("takes a bounded number per address and per server a minute, answering every request the same", async () => {
    ClientErrorReport.configure({ perAddress: 2, perServer: 3 });
    const answers = [];
    for (let i = 0; i < 4; i += 1) answers.push(await answerOf(post({ ...report, message: `first ${i}` })));
    for (let i = 0; i < 3; i += 1)
      answers.push(await answerOf(post({ ...report, message: `other ${i}` }, { address: "203.0.113.9" })));
    await ErrorReporting.flush();

    expect(answers.every((answer) => JSON.stringify(answer) === JSON.stringify(constantAnswer))).toBe(true);
    expect(reported.map(([error]) => (error as BrowserError).data.message)).toEqual(["first 0", "first 1", "other 0"]);
  });

  test("counts an IPv6 address by its /64", async () => {
    ClientErrorReport.configure({ perAddress: 2 });
    const from = (address: string) => answerOf(post({ ...report, message: address }, { address }));
    for (const host of ["1", "2", "3", "ffff:ffff:ffff:ffff"]) await from(`2001:db8:1:2::${host}`);
    await from("2001:db8:1:3::1");
    await ErrorReporting.flush();

    expect(reported.map(([error]) => (error as BrowserError).data.message)).toEqual([
      "2001:db8:1:2::1",
      "2001:db8:1:2::2",
      "2001:db8:1:3::1",
    ]);
  });

  test("takes one page view's id as often as its page sends, from whatever address", async () => {
    ClientErrorReport.configure({ perAddress: 100 });
    const second = { ...report, requestId: ClientReportId.sign(otherPageId) };
    for (let i = 0; i < ClientErrorReport.perPageView + 3; i += 1)
      await answerOf(post({ ...report, message: `again ${i}` }, { address: `198.51.100.${i}` }));
    await answerOf(post({ ...second, message: "another page view" }));
    await ErrorReporting.flush();

    expect(ClientErrorReport.perPageView).toBe(5);
    expect(reported.map(([error, context]) => [(error as BrowserError).data.message, context.traceId])).toEqual([
      ...[0, 1, 2, 3, 4].map((i) => [`again ${i}`, pageId]),
      ["another page view", otherPageId],
    ]);
  });

  test("spends none of the server's minute on a body that names no id it gave a page view", async () => {
    ClientErrorReport.configure({ perServer: 2 });
    const unsigned = [
      "{not json",
      { ...report, requestId: pageId },
      { ...report, requestId: `${pageId}.${"A".repeat(22)}` },
      { ...report, kind: "warning" },
    ];
    for (let i = 0; i < 40; i += 1)
      await answerOf(post(unsigned[i % unsigned.length], { address: `2001:db8:${i.toString(16)}::1` }));
    await answerOf(post({ ...report, message: "a real one" }));
    await answerOf(post({ ...report, message: "and another" }));
    await answerOf(post({ ...report, message: "past the server's minute" }));
    await ErrorReporting.flush();

    expect(reported.map(([error]) => (error as BrowserError).data.message)).toEqual(["a real one", "and another"]);
  });

  test("gives its id only to the page views its sample drew, and takes a report only with that id", async () => {
    ClientErrorReport.configure({ sampleRate: 0.5 });
    const inSample = `00000000${pageId.slice(8)}`;
    const outOfSample = `ffffffff${pageId.slice(8)}`;
    const given = ClientErrorReport.timingEntry("no-cache", inSample)?.split("desc=")[1];
    expect(ClientReportId.verify(given)).toBe(inSample);
    expect(ClientErrorReport.timingEntry("no-cache", outOfSample)).toBeNull();

    await answerOf(post({ ...report, requestId: outOfSample }));
    await answerOf(post({ ...report, requestId: given }));
    await ErrorReporting.flush();
    expect(reported.map(([, context]) => context.traceId)).toEqual([inSample]);
  });
});

describe("ClientErrorReport to a page whose id it takes no longer", () => {
  const stale = { ...report, requestId: ClientReportId.sign(pageId, Date.now() - 2 * ClientReportId.bucketMs) };
  const send = (
    body: unknown = stale,
    { trace = RequestTrace.fresh(), ...from }: Parameters<typeof post>[1] & { trace?: RequestTrace } = {},
  ) => RequestTrace.run(trace, () => answerOf(post(body, from)));

  test("answers a page of the app's own origin, or a shell's, with the next id, which it then takes", async () => {
    ClientErrorReport.configure(true);
    const trace = RequestTrace.fresh();
    const answer = await send(stale, { trace });
    expect([answer.status, ClientReportId.verify(answer.body)]).toEqual([200, trace.traceId]);
    expect(answer.headers).toMatchObject({ "cache-control": "no-store" });
    expect(answer.headers["access-control-allow-origin"]).toBeUndefined();
    await ErrorReporting.flush();
    expect(reported).toEqual([]);

    await answerOf(post({ ...stale, requestId: answer.body, message: "ten hours in" }));
    await ErrorReporting.flush();
    expect(reported.map(([error, { traceId }]) => [(error as BrowserError).data.message, traceId])).toEqual([
      ["ten hours in", trace.traceId],
    ]);

    expect((await send({})).status).toBe(200);
    const shell = { origin: "app://localhost", "sec-fetch-site": "cross-site" };
    expect((await send(stale, { headers: shell })).headers["access-control-allow-origin"]).toBe("app://localhost");
    //? Safari before 16.4 names its origin and sends no `Sec-Fetch-Site`.
    const unnamed = post(stale);
    unnamed.headers.delete("sec-fetch-site");
    expect((await RequestTrace.run(trace, () => answerOf(unnamed))).status).toBe(200);
  });

  test("gives none to another site's page, for a body it cannot read, or while reports are off or sampled at none", async () => {
    expect(await send()).toEqual(constantAnswer);
    ClientErrorReport.configure({ perAddress: 100 });
    const elsewhere: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site", origin: "https://elsewhere.test" },
      { "sec-fetch-site": "same-site", origin: "http://admin.shop.test" },
      { "sec-fetch-site": "none" },
      { origin: "null" },
      { "content-type": "application/json" },
    ];
    for (const headers of elsewhere) expect(await send(stale, { headers })).toEqual(constantAnswer);
    expect(await send("{not json")).toEqual(constantAnswer);
    expect(await send({ ...report, message: "one it takes" })).toEqual(constantAnswer);
    ClientErrorReport.configure({ sampleRate: 0 });
    expect(await send()).toEqual(constantAnswer);
    await ErrorReporting.flush();
    expect(reported.map(([error]) => (error as BrowserError).data.message)).toEqual(["one it takes"]);
  });

  test("counts it against the address, and draws no page view a second time", async () => {
    ClientErrorReport.configure({ perAddress: 2, sampleRate: 0.01 });
    const trace = new RequestTrace({
      traceId: `ffffffff${pageId.slice(8)}`,
      parentSpanId: null,
      sampled: false,
      link: null,
    });
    const answers = [];
    for (let i = 0; i < 3; i += 1) answers.push(await send(stale, { trace }));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 204]);
    expect((await send(stale, { trace, address: "203.0.113.9" })).status).toBe(200);
  });
});

describe("ClientErrorReport from a native shell's page", () => {
  const shellOrigin = "https://app.localhost";
  const ask = (origin: string | null = shellOrigin, address = "198.51.100.7", trace = RequestTrace.fresh()) => {
    const req = new Request(`http://shop.test${ClientErrorReport.path}`, {
      headers: origin === null ? {} : { origin, "sec-fetch-site": "cross-site" },
    });
    addresses.set(req, address);
    return RequestTrace.run(trace, () => answerOf(req));
  };
  const fromShell = (body: unknown, address?: string) =>
    post(body, { address, headers: { origin: shellOrigin, "sec-fetch-site": "cross-site" } });
  const emptyShellAnswer = {
    ...constantAnswer,
    headers: { ...constantAnswer.headers, "access-control-allow-origin": shellOrigin, vary: "origin" },
  };

  test("gives a shell's page an id it alone may read, and a browser page or a closed route none", async () => {
    expect(await ask()).toEqual(emptyShellAnswer);
    ClientErrorReport.configure(true);
    const trace = RequestTrace.fresh();
    const answer = await ask(shellOrigin, "198.51.100.7", trace);

    expect(answer.status).toBe(200);
    expect(ClientReportId.verify(answer.body)).toBe(trace.traceId);
    expect(answer.headers).toMatchObject({
      "access-control-allow-origin": shellOrigin,
      "cache-control": "no-store",
      vary: "origin",
    });
    expect((await ask("app://localhost")).headers["access-control-allow-origin"]).toBe("app://localhost");
    for (const origin of ["http://shop.test", "https://elsewhere.test", "null", null])
      expect(await ask(origin)).toEqual(constantAnswer);
  });

  test("counts each ask against the address, and gives an id only to the asks its sample drew", async () => {
    ClientErrorReport.configure({ perAddress: 2, sampleRate: 0.5 });
    const inSample = new RequestTrace({
      traceId: `00000000${pageId.slice(8)}`,
      parentSpanId: null,
      sampled: false,
      link: null,
    });
    const outOfSample = new RequestTrace({ ...inSample, traceId: `ffffffff${pageId.slice(8)}` });
    const answers = [
      await ask(shellOrigin, "198.51.100.7", outOfSample),
      await ask(shellOrigin, "198.51.100.7", inSample),
      await ask(shellOrigin, "198.51.100.7", inSample),
    ];
    await answerOf(fromShell({ ...report, requestId: answers[1]?.body, message: "past the address's minute" }));
    await ErrorReporting.flush();

    expect(answers.map(({ status, body }) => [status, body === "" ? "" : ClientReportId.verify(body)])).toEqual([
      [204, ""],
      [200, inSample.traceId],
      [429, ""],
    ]);
    expect(answers.map(({ headers }) => headers["access-control-allow-origin"])).toEqual(
      answers.map(() => shellOrigin),
    );
    expect(reported).toEqual([]);
  });

  test("hands the reporter a shell's report with the shell it names and the id it was given", async () => {
    ClientErrorReport.configure(true);
    const emitted = spyOn((await import("akanjs/common")).Logger, "emit").mockImplementation(() => undefined);
    try {
      const { body: requestId } = await ask();
      const traceId = ClientReportId.verify(requestId);
      const sent = {
        ...report,
        requestId,
        routeId: null,
        kind: "rejection",
        name: "AkanNativeError",
        shell: "android",
      };
      expect(await answerOf(fromShell(sent))).toEqual(emptyShellAnswer);
      await answerOf(fromShell({ ...sent, message: "a shell it cannot be", shell: "playstation" }));
      await answerOf(post({ ...sent, message: "a browser page that claims a shell" }));
      await answerOf(fromShell({ ...sent, kind: "crash", name: "SIGSEGV", message: "The app's native code crashed" }));
      await ErrorReporting.flush();

      expect(reported.map(([error, context]) => [(error as BrowserError).data.shell, context])).toEqual([
        ["android", { source: "client", traceId, endpoint: null, routeId: null, accountId: null, digest: null }],
        [null, expect.objectContaining({ traceId })],
        [null, expect.objectContaining({ traceId })],
        ["android", expect.objectContaining({ traceId })],
      ]);
      expect(String(emitted.mock.calls[3]?.[0].message)).toBe(
        "Native android app error (crash) on an unknown route: SIGSEGV: The app's native code crashed",
      );
      expect(String(emitted.mock.calls[0]?.[0].message)).toBe(
        "Native android page error (rejection) on an unknown route: AkanNativeError: price was undefined",
      );
    } finally {
      emitted.mockRestore();
    }
  });

  test("lets no phone take a crash for told that a limit turned away", async () => {
    const crash = {
      name: "SIGSEGV",
      message: "The app's native code crashed in 1.4.0 (57)",
      stack: "at libshop.so 0x10",
    };
    const url = `http://shop.test${ClientErrorReport.path}`;
    let address = "";
    const fetched = spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init: RequestInit = {}) => {
      const req = new Request(url, {
        ...init,
        headers: { origin: shellOrigin, ...(init.body ? { "content-type": "text/plain;charset=UTF-8" } : {}) },
      });
      addresses.set(req, address);
      return await RequestTrace.run(RequestTrace.fresh(), () => ClientErrorReport.handle(req));
    }) as unknown as typeof fetch);
    try {
      for (const phones of [Array(8).fill("203.0.113.7"), Array.from({ length: 150 }, (_, i) => `198.51.100.${i}`)]) {
        ClientErrorReport.configure(true);
        reported = [];
        const told: boolean[] = [];
        for (address of phones as string[])
          told.push(await new ClientErrorSession({ url, shell: "android" }).send(crash, "crash", null));
        await ErrorReporting.flush();
        expect(told.filter(Boolean)).toHaveLength(reported.length);
        expect(told).toContain(false);
      }
    } finally {
      fetched.mockRestore();
    }
  });

  test("tells a browser page over a limit nothing", async () => {
    ClientErrorReport.configure({ perAddress: 1 });
    await answerOf(post());
    expect(await answerOf(post())).toEqual(constantAnswer);
    await ErrorReporting.flush();
  });

  test("spends only the address's minute on a shell's body that names no id this server signed", async () => {
    ClientErrorReport.configure({ perServer: 1 });
    for (let i = 0; i < 20; i += 1)
      await answerOf(fromShell({ ...report, requestId: `${pageId}.${"A".repeat(22)}` }, `2001:db8:${i}::1`));
    await answerOf(fromShell({ ...report, message: "a real one" }));
    await ErrorReporting.flush();

    expect(reported.map(([error]) => (error as BrowserError).data.message)).toEqual(["a real one"]);
  });
});

describe("a page's request id for its reports", () => {
  const context = new WebRouteContext({ prodMode: true } as unknown as ConstructorParameters<
    typeof WebRouteContext
  >[0]);
  const page = (headers: Record<string, string> = {}) => new Request("http://shop.test/en/orders/7", { headers });
  const timingOf = (req: Request, trace = RequestTrace.fresh()) => ({
    trace,
    timing: RequestTrace.run(trace, () => context.htmlResponseHeaders(200, req).get("Server-Timing")),
  });
  const savedCacheControl = process.env.AKAN_HTML_CACHE_CONTROL;
  afterEach(() => {
    if (savedCacheControl === undefined) delete process.env.AKAN_HTML_CACHE_CONTROL;
    else process.env.AKAN_HTML_CACHE_CONTROL = savedCacheControl;
  });

  test("rides the document's Server-Timing only while reports are on", () => {
    expect(timingOf(page()).timing).toBeNull();
    ClientErrorReport.configure(true);
    const { trace, timing } = timingOf(page());
    expect(timing).toBe(`akan-report;desc=${ClientReportId.sign(trace.traceId)}`);
    expect(ClientReportId.verify(timing?.split("desc=")[1])).toBe(trace.traceId);
    expect(timingOf(page({ cookie: "session=1" })).timing).toStartWith("akan-report;desc=");
  });

  test("is left off a page a shared cache may store, so no stored copy hands it to another visitor", () => {
    ClientErrorReport.configure(true);
    process.env.AKAN_HTML_CACHE_CONTROL = "public, max-age=60";
    expect(timingOf(page()).timing).toBeNull();
    process.env.AKAN_HTML_CACHE_CONTROL = "off";
    expect(timingOf(page()).timing).toBeNull();
  });
});
