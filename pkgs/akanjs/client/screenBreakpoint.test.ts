import { beforeAll, describe, expect, test } from "bun:test";
import { getRequestDynamicUsage, requestStorage } from "../fetch/requestStorage";
import { setTestEnv } from "../store/store.fixture";
import { ScreenBreakpoint } from "./screenBreakpoint";

const phone = "Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36";
const laptop = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

const during = async <Value>(headers: Record<string, string>, read: () => Value) => {
  if (!requestStorage) throw new Error("no request storage on this runtime");
  return await requestStorage.run(new Request("https://example.test/", { headers }), async () => read());
};

beforeAll(() => {
  setTestEnv("breakpointtest");
});

describe("ScreenBreakpoint on the server", () => {
  test("reads the breakpoint the browser left in its cookie, and marks the request as read by cookie", async () => {
    const seen = await during({ cookie: `${ScreenBreakpoint.cookie}=md`, "user-agent": phone }, () => ({
      current: ScreenBreakpoint.current(),
      md: ScreenBreakpoint.matches("md"),
      lg: ScreenBreakpoint.matches("lg"),
      usage: { ...getRequestDynamicUsage() },
    }));
    expect(seen).toMatchObject({ current: "md", md: true, lg: false, usage: { cookies: true } });
  });

  test("takes a phone for a mobile user agent and a laptop for any other while no cookie says", async () => {
    expect(await during({ "user-agent": phone }, () => ScreenBreakpoint.current())).toBe("base");
    expect(await during({ "user-agent": laptop, "sec-ch-ua-mobile": "?1" }, () => ScreenBreakpoint.current())).toBe(
      "base",
    );
    expect(await during({ "user-agent": laptop }, () => ScreenBreakpoint.current())).toBe("xl");
    expect(await during({}, () => [ScreenBreakpoint.matches("xl"), ScreenBreakpoint.matches("2xl")])).toEqual([
      true,
      false,
    ]);
  });

  test("guesses again for a cookie that names no breakpoint", async () => {
    const headers = { cookie: `${ScreenBreakpoint.cookie}=huge`, "user-agent": phone };
    expect(await during(headers, () => ScreenBreakpoint.current())).toBe("base");
  });
});

describe("ScreenBreakpoint.redraw", () => {
  test("sends one refresh for the asks of one turn, over the layouts when a layout asked", async () => {
    const sent: unknown[] = [];
    const refresh = (options: unknown) => void sent.push(options);
    ScreenBreakpoint.redraw("page", refresh);
    ScreenBreakpoint.redraw("all", refresh);
    ScreenBreakpoint.redraw("page", refresh);
    expect(sent).toEqual([]);
    await Promise.resolve();
    expect(sent).toEqual([{ scope: "all" }]);

    ScreenBreakpoint.redraw("page", refresh);
    await Promise.resolve();
    expect(sent).toEqual([{ scope: "all" }, { scope: "page" }]);
  });
});
