import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { SignalContext } from "../signal/signalContext";
import { ScriptPolicyReport } from "./scriptPolicyReport";

const routeOf = (pathname: string) => (pathname.startsWith("/en/orders/") ? "/[lang]/orders/[orderId]" : undefined);
const post = (body: unknown, contentType: string) =>
  new Request(`http://shop.test${ScriptPolicyReport.path}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": contentType },
  });

let emit: Mock<typeof Logger.emit>;
const lines = () => emit.mock.calls.map(([record]) => record.message ?? "");

beforeEach(() => {
  emit = spyOn(Logger, "emit").mockImplementation(() => undefined);
});
afterEach(() => emit.mockRestore());

describe("ScriptPolicyReport", () => {
  test("reads the report each browser sends, by report-uri and through the Reporting API", async () => {
    const firefox = {
      "csp-report": {
        "document-uri": "https://shop.test/en/orders/1?token=secret",
        "violated-directive": "script-src-elem",
        "effective-directive": "script-src-elem",
        "blocked-uri": "inline",
        "source-file": "https://shop.test/en/orders/1?token=secret",
        "line-number": 12,
        "script-sample": "window.track()",
        disposition: "enforce",
      },
    };
    const webkitUri = {
      type: "csp-violation",
      url: "https://shop.test/en/orders/2",
      "csp-report": { "document-uri": "https://shop.test/en/orders/2", "effective-directive": "script-src-attr" },
    };
    const reporting = [
      {
        type: "csp-violation",
        url: "https://shop.test/en/cart",
        body: {
          documentURL: "https://shop.test/en/cart",
          effectiveDirective: "script-src-elem",
          blockedURL: "https://tags.example/loader.js?id=abc",
          disposition: "report",
        },
      },
      { type: "deprecation", url: "https://shop.test/en/cart", body: { id: "x" } },
    ];
    const webkitTo = {
      type: "csp-violation",
      url: "https://shop.test/en/help",
      body: { effectiveDirective: "wasm-eval" },
    };

    for (const [body, type] of [
      [firefox, "application/csp-report"],
      [webkitUri, "application/csp-report"],
      [reporting, "application/reports+json"],
      [webkitTo, "application/reports+json"],
    ] as const)
      expect((await ScriptPolicyReport.handle(post(body, type), routeOf)).status).toBe(204);

    expect(lines()).toEqual([
      "The script policy refused inline (script-src-elem) on /[lang]/orders/[orderId] at https://shop.test/en/orders/1:12: window.track()",
      "The script policy refused inline (script-src-attr) on /[lang]/orders/[orderId]",
      "The script policy would refuse https://tags.example/loader.js (script-src-elem) on /en/cart",
      "The script policy refused inline (wasm-eval) on /en/help",
    ]);
    expect(lines().join("\n")).not.toContain("secret");
  });

  test("logs a kind of violation once, whatever page of its route or visitor sends it", async () => {
    const report = (orderId: number) => ({
      "csp-report": {
        "document-uri": `https://shop.test/en/orders/${orderId}`,
        "effective-directive": "script-src-elem",
        "blocked-uri": "eval",
      },
    });
    for (const orderId of [10, 11, 12])
      await ScriptPolicyReport.handle(post(report(orderId), "application/csp-report"), routeOf);

    expect(lines()).toEqual(["The script policy refused eval (script-src-elem) on /[lang]/orders/[orderId]"]);
  });

  test("takes no control character, line break or long field into the log, and answers every post alike", async () => {
    const answers = await Promise.all([
      ScriptPolicyReport.handle(
        post(
          {
            "csp-report": {
              "document-uri": "https://shop.test/en/\u001b[31mred",
              "effective-directive": "script-src-elem",
              "script-sample": `a\nb\u0007${"x".repeat(500)}`,
            },
          },
          "application/csp-report",
        ),
        routeOf,
      ),
      ScriptPolicyReport.handle(post("{not json", "application/csp-report"), routeOf),
      ScriptPolicyReport.handle(
        post({ "csp-report": { "effective-directive": "x; y" } }, "application/csp-report"),
        routeOf,
      ),
      ScriptPolicyReport.handle(post({ "csp-report": { "effective-directive": "img-src" } }, "text/plain"), routeOf),
      ScriptPolicyReport.handle(post("x".repeat(ScriptPolicyReport.maxBodyBytes + 1), "application/json"), routeOf),
    ]);
    const [line = ""] = lines();

    expect(answers.map(({ status }) => status)).toEqual([204, 204, 204, 204, 204]);
    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual(["", "", "", "", ""]);
    expect(lines()).toHaveLength(1);
    expect([...line].filter((char) => char < " ")).toEqual([]);
    expect(line).toContain("a\\nb");
    expect(line.length).toBeLessThan(400);
  });

  test("answers only a post", async () => {
    const answer = await ScriptPolicyReport.handle(new Request(`http://shop.test${ScriptPolicyReport.path}`), routeOf);

    expect([answer.status, answer.headers.get("allow")]).toEqual([405, "POST"]);
  });

  test("stops logging after a bounded number of kinds, and says so once", async () => {
    const kinds = Array.from({ length: ScriptPolicyReport.maxGroups + 10 }, (_, index) => ({
      type: "csp-violation",
      body: { documentURL: `https://shop.test/en/page-${index}`, effectiveDirective: "script-src-elem" },
    }));
    for (let at = 0; at < kinds.length; at += 50)
      await ScriptPolicyReport.handle(post(kinds.slice(at, at + 50), "application/reports+json"), routeOf);
    const capped = lines().filter((line) => line.includes("logs no more"));

    expect(emit.mock.calls.length).toBeLessThanOrEqual(ScriptPolicyReport.maxGroups + 1);
    expect(capped).toHaveLength(1);
  });
});

describe("ScriptPolicyReport per address", () => {
  const addresses = new WeakMap<Request, string>();
  const report = { "csp-report": { "document-uri": "https://shop.test/en/cart", "effective-directive": "img-src" } };
  const from = (address: string) => {
    const req = post(report, "application/csp-report");
    addresses.set(req, address);
    return req;
  };
  const statusesFrom = async (address: string, count: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < count; i += 1) statuses.push((await ScriptPolicyReport.handle(from(address), routeOf)).status);
    return statuses;
  };
  const accepted = (count: number) => Array.from({ length: count }, () => 204);

  beforeEach(() => {
    SignalContext.setHttpPeerResolver((req) => ({ address: addresses.get(req) ?? "192.0.2.1", port: 1 }));
  });
  afterEach(() => {
    SignalContext.setHttpPeerResolver(null);
  });

  test("takes a page's reports as before, then answers 429 with Retry-After and leaves the body unread", async () => {
    expect(await statusesFrom("198.51.100.1", ScriptPolicyReport.perAddress)).toEqual(
      accepted(ScriptPolicyReport.perAddress),
    );
    const refused = from("198.51.100.1");
    const answer = await ScriptPolicyReport.handle(refused, routeOf);

    expect([answer.status, answer.headers.get("retry-after"), await answer.text()]).toEqual([429, "60", ""]);
    expect(refused.bodyUsed).toBe(false);
    expect(await statusesFrom("198.51.100.2", 1)).toEqual([204]);
  });

  test("takes an address again once its window has passed", async () => {
    const startedAt = Math.ceil(performance.now());
    const clock = spyOn(performance, "now").mockReturnValue(startedAt);
    await statusesFrom("198.51.100.3", ScriptPolicyReport.perAddress);
    expect(await statusesFrom("198.51.100.3", 1)).toEqual([429]);

    clock.mockReturnValue(startedAt + ScriptPolicyReport.windowMs);
    const again = await statusesFrom("198.51.100.3", 1);
    clock.mockRestore();
    expect(again).toEqual([204]);
  });

  test("forgets the oldest address rather than grow past its bound", async () => {
    await statusesFrom("198.51.100.4", ScriptPolicyReport.perAddress);
    expect(await statusesFrom("198.51.100.4", 1)).toEqual([429]);

    for (let i = 0; i < ScriptPolicyReport.maxAddresses; i += 1)
      await ScriptPolicyReport.handle(from(`10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`), routeOf);

    expect(await statusesFrom("198.51.100.4", 1)).toEqual([204]);
  });
});
