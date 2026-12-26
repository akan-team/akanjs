import { afterEach, describe, expect, test } from "bun:test";
import { akanNativeGlobal, BACKGROUND_PAGE, readBoot } from "../src/boot.ts";

const g = globalThis as { __AKAN_NATIVE__?: unknown; location?: unknown };
const { location } = g;

afterEach(() => {
  delete g.__AKAN_NATIVE__;
  g.location = location;
});

describe("what a page is told of the plugins", () => {
  const plugins = {
    camera: { methods: ["takePhoto"], events: [] },
    "secure-storage": { methods: ["get", "getLocked"], events: [] },
  };
  const at = (pathname: string) => {
    g.location = { pathname, origin: "app://localhost" };
    Object.assign(akanNativeGlobal(), {
      plugins,
      windowless: ["secure-storage"],
      windowed: { "secure-storage": ["getLocked"] },
    });
    return readBoot().plugins;
  };

  test("the background page: those that need no window, without their methods that do", () => {
    expect(at(`/${BACKGROUND_PAGE}`)).toEqual({ "secure-storage": { methods: ["get"], events: [] } });
  });

  test("any other page: all of them", () => {
    expect(at("/")).toEqual(plugins);
  });
});
