import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { Logger, type LogRecord } from "akanjs/common";
import { ClientReport } from "./clientReport";
import { HmrWsHub } from "./hmr/wsHub";

const records: LogRecord[] = [];
const stop = Logger.addSink((entry) => void records.push(entry.record));
afterEach(() => {
  records.length = 0;
});
afterAll(stop);

describe("ClientReport", () => {
  test("refuses a frame that is not a well-formed report", () => {
    expect(ClientReport.parse({ type: "client-report", kind: "error", message: "x", href: "/" })).toBeNull();
    expect(
      ClientReport.parse({ type: "client-report", kind: "crash", message: "x", href: "/", client: "ssr" }),
    ).toBeNull();
    expect(ClientReport.parse({ type: "sync-navigation", clientId: "a", href: "/" })).toBeNull();
  });

  test("strips terminal escapes and keeps the top of the stack", () => {
    const report = ClientReport.parse({
      type: "client-report",
      kind: "error",
      message: "TypeError: x is not a function\u001b[2J\u0007",
      stack: "TypeError: x is not a function\n    at Board (http://localhost:8282/board.js:3:9)\n    at render",
      href: "/en/board",
      client: "csr",
      platform: "android",
      target: "shop",
    });
    expect(report).not.toBeNull();
    expect(ClientReport.describe(report as NonNullable<typeof report>)).toBe(
      [
        "Uncaught error on /en/board (csr android shop): TypeError: x is not a function",
        "    at Board (http://localhost:8282/board.js:3:9)",
        "    at render",
      ].join("\n"),
    );
  });

  test("keeps the head on one line, so no field can start a line of its own", () => {
    const report = ClientReport.parse({
      type: "client-report",
      kind: "error",
      message: "boom\n[Gateway] 1 - ready\r next\u0085",
      stack: "boom\n[Gateway] 2 - ready\n    at render",
      href: "/en/\n[Gateway] 3",
      client: "csr",
      platform: "ios x",
      target: "shop\nx",
    });
    expect(report).not.toBeNull();
    const lines = ClientReport.describe(report as NonNullable<typeof report>).split("\n");
    expect(lines[0]).toBe(
      "Uncaught error on /en/\\n[Gateway] 3 (csr ios\\nx shop\\nx): boom\\n[Gateway] 1 - ready\\nnext",
    );
    expect(lines.slice(1).every((line) => line.startsWith("    "))).toBe(true);
  });

  test("names what draws one time on both sides under a hydration error over two times, however long React's tree is", () => {
    const linesOf = (
      browser: string,
      server: string,
      message = "Hydration failed because the server rendered text",
    ) => {
      const tree = "    <Layout>\n".repeat(500);
      const report = ClientReport.parse({
        type: "client-report",
        kind: "error",
        message: `${message} didn't match the client.\n\n${tree}      <p>\n+       ${browser}\n-       ${server}\n`,
        href: "/en/shop",
        client: "ssr",
      });
      return ClientReport.describe(report as NonNullable<typeof report>).split("\n");
    };
    for (const [browser, server] of [
      ["open until 00:00", "open until 23:59"],
      ["2026-12-29", "2026-12-28"],
      ["3분 전", "1분 전"],
      ["2 hours left", "3 hours left"],
    ] as const) {
      const [, hint, ...rest] = linesOf(browser, server);
      expect(hint).toStartWith("    The server and the browser wrote two different times: `useNow` of akanjs/webkit");
      expect(rest).toEqual([]);
    }
    expect(linesOf("3 items", "2 items")).toHaveLength(1);
    expect(linesOf("at 09:00", "closed")).toHaveLength(1);
    expect(linesOf("09:00", "08:00", "Refused: the text")).toHaveLength(1);
  });

  test("the HMR hub logs a report even with sync navigation off", () => {
    const hub = new HmrWsHub();
    hub.handleMessage(
      JSON.stringify({ type: "client-report", kind: "rejection", message: "denied", href: "/en/", client: "ssr" }),
    );
    hub.handleMessage("not json");

    const logged = records.filter((record) => record.name === "ClientReport");
    expect(logged).toEqual([
      expect.objectContaining({
        level: "error",
        message: "Unhandled rejection on /en/ (ssr): denied",
        attrs: expect.objectContaining({ kind: "rejection", href: "/en/", client: "ssr" }),
      }),
    ]);
  });
});
