import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Logger, type LogRecord } from "akanjs/common";
import { ClientReport } from "./clientReport";
import { HmrClientReports } from "./hmr/browser/hmrClientReports";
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

  describe("a hydration error, as the page reports it", () => {
    const place = Object.getOwnPropertyDescriptor(globalThis, "location");
    beforeAll(() => {
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: { search: "", pathname: "/en/shop" },
      });
    });
    afterAll(() => {
      if (place) Object.defineProperty(globalThis, "location", place);
      else Reflect.deleteProperty(globalThis, "location");
    });

    const linesOf = (
      browser: string,
      server: string,
      message = "Hydration failed because the server rendered text",
    ) => {
      const sent: string[] = [];
      const reports = new HmrClientReports("ssr");
      const socket = { readyState: WebSocket.OPEN, send: (text: string) => void sent.push(text) };
      reports.heard(socket as unknown as WebSocket);
      const tree = "    <Layout>\n".repeat(500);
      const error = new Error(
        `${message} didn't match the client.\n\n${tree}      <p>\n+       ${browser}\n-       ${server}\n`,
      );
      error.stack = "";
      reports.report("error", error);
      const report = ClientReport.parse(JSON.parse(sent[0] ?? "null"));
      return ClientReport.describe(report as NonNullable<typeof report>).split("\n");
    };

    test.each([
      ["open until 00:00", "open until 23:59"],
      ["12/29/2026, 4:15:30 PM", "12/28/2026, 11:15:30 PM"],
      ["2026-12-29", "2026-12-28"],
      ["2026. 12. 29. 오전 12:00", "2026. 12. 28. 오후 3:00"],
      ["12월 29일", "12월 28일"],
      ["Dec 29, 2026", "Dec 28, 2026"],
      ["December 29, 2026", "December 28, 2026"],
      ["15시", "14시"],
      ["15시 30분", "14시 30분"],
      ["3분 전", "1분 전"],
      ["3주 전", "2주 전"],
      ["3 weeks ago", "2 weeks ago"],
      ["2 hours left", "3 hours left"],
    ])("names what draws one time on both sides over %p and %p, however long React's tree is", (browser, server) => {
      const [head, hint, ...rest] = linesOf(browser, server);
      expect(head).toStartWith("Uncaught error on /en/shop (ssr): Error: Hydration failed because");
      expect(hint).toStartWith("    The server and the browser wrote two different times: `useNow` of akanjs/webkit");
      expect(rest).toEqual([]);
    });

    test.each([
      ["3 items", "2 items"],
      ["at 09:00", "closed"],
      ["$1234.50", "$1234.05"],
      ["010-1234-5678", "010-9876-5432"],
      ["order 2041-7731", "order 2041-9918"],
      ["4:15", "4:30"],
      ["9:41", "9:42"],
      ["3분 예약", "2분 예약"],
      ["3시리즈", "5시리즈"],
    ])("says nothing of times over %p and %p", (browser, server) => {
      expect(linesOf(browser, server)).toHaveLength(1);
    });

    test("says nothing of times over an error that is none of hydration", () => {
      expect(linesOf("09:00", "08:00", "Refused: the text")).toHaveLength(1);
    });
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
