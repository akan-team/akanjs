import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { Logger } from "akanjs/common";
import { until } from "../test/until";
import { NativeThemeColor } from "./nativeThemeColor";

let host: MockHost | null = null;
//? The first load of the plugin takes longer than settle() on a busy Mac, and the test then read no request at all.
beforeAll(async () => {
  await import("@akanjs/native/plugins/appearance");
});
afterEach(() => {
  mock.restore();
  host?.uninstall();
  host = null;
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const sent = () => (host?.requests ?? []).filter((request) => request.method === "setThemeColor");

describe("NativeThemeColor", () => {
  test("turns a painted pixel into the hex a shell parses, and a transparent one into nothing", () => {
    expect(NativeThemeColor.pixelHex([12, 30, 62, 255])).toBe("#0c1e3e");
    expect(NativeThemeColor.pixelHex([255, 255, 255, 128])).toBe("#ffffff");
    expect(NativeThemeColor.pixelHex([12, 30, 62, 0])).toBeNull();
    expect(NativeThemeColor.hex("#0C1E3E")).toBe("#0c1e3e");
  });

  test("sends a phone's shell each new color once, and null once the page names none", async () => {
    host = installMockHost({ platform: "ios", plugins: { appearance: { methods: { setThemeColor: () => {} } } } });
    NativeThemeColor.follow("#0c1e3e");
    NativeThemeColor.follow("#0C1E3E");
    NativeThemeColor.follow("#ffffff");
    NativeThemeColor.follow(null);
    await until(() => sent().length === 3);
    expect(sent().map((request) => request.args)).toEqual([
      { color: "#0c1e3e" },
      { color: "#ffffff" },
      { color: null },
    ]);
  });

  test("sends a color only once the shell has taken the one before it", async () => {
    const taken: string[] = [];
    host = installMockHost({
      platform: "ios",
      plugins: {
        appearance: {
          methods: {
            setThemeColor: async ({ color }: { color: string }) => {
              await new Promise((resolve) => setTimeout(resolve, color === "#111111" ? 20 : 0));
              taken.push(color);
            },
          },
        },
      },
    });
    NativeThemeColor.follow("#111111");
    NativeThemeColor.follow("#eeeeee");
    await until(() => taken.length === 2);
    expect(taken).toEqual(["#111111", "#eeeeee"]);
  });

  test("still sends the next color after the shell refused one", async () => {
    const warn = spyOn(Logger, "warn").mockImplementation(() => {});
    host = installMockHost({
      platform: "ios",
      plugins: {
        appearance: {
          methods: {
            setThemeColor: ({ color }: { color: string }) => {
              if (color === "#222222") throw new Error("refused");
            },
          },
        },
      },
    });
    NativeThemeColor.follow("#222222");
    NativeThemeColor.follow("#dddddd");
    await until(() => sent().length === 2);
    expect(sent().map((request) => request.args)).toEqual([{ color: "#222222" }, { color: "#dddddd" }]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test("leaves alone a shell built before setThemeColor, and one whose capabilities deny it", async () => {
    const warn = spyOn(Logger, "warn");
    host = installMockHost({ platform: "android", plugins: { appearance: { methods: { get: () => null } } } });
    NativeThemeColor.follow("#123456");
    await settle();
    host.uninstall();

    host = installMockHost({
      platform: "android",
      plugins: { appearance: { methods: { setThemeColor: () => {} } } },
      acl: { grants: [] },
    });
    NativeThemeColor.follow("#654321");
    await settle();
    expect(host.requests).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});
