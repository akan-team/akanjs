import { describe, expect, test } from "bun:test";
import { browserCommandOf } from "./openBrowser";

describe("browserCommandOf", () => {
  test("opens a Windows URL without cmd, so & and | stay in the URL", () => {
    const url = "https://auth.example.com/authorize?a=1&calc.exe|x^y";

    const command = browserCommandOf(url, "win32");

    expect(command?.slice(0, 2)).toEqual(["rundll32", "url.dll,FileProtocolHandler"]);
    expect(command).not.toContain("cmd");
    expect(command?.[2]).toBe(new URL(url).href);
  });

  test("keeps a query string whole on every platform", () => {
    const url = "http://localhost:8282/studio?view=page&editor=code";

    expect(browserCommandOf(url, "darwin")).toEqual(["open", url]);
    expect(browserCommandOf(url, "linux")).toEqual(["xdg-open", url]);
    expect(browserCommandOf(url, "win32")?.at(-1)).toBe(url);
  });

  test("refuses anything that is not http(s)", () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ms-settings:", "not a url", ""])
      expect(browserCommandOf(url, "win32")).toBeNull();
  });
});
