import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { mount } from "../store/mount.fixture";
import { setTestEnv } from "../store/store.fixture";
import { BreakpointWatch } from "./BreakpointWatch";
import { getCookie } from "./cookie";
import { pageActivityContext } from "./csrTypes";
import { breakpointQuery, type TailwindBreakpoint } from "./frameConfig";
import { router } from "./router";
import { ScreenBreakpoint } from "./screenBreakpoint";

//? A stand-in for the browser's media queries: `turn` moves the screen to a breakpoint and tells who listens.
class Screen {
  static #at: TailwindBreakpoint | "base" = "base";
  static readonly #listeners = new Set<() => void>();
  static readonly #original = window.matchMedia;

  static install(at: TailwindBreakpoint | "base") {
    Screen.#at = at;
    window.matchMedia = ((query: string) => ({
      media: query,
      get matches() {
        const widest = ScreenBreakpoint.names.indexOf(Screen.#at);
        return ScreenBreakpoint.names.some(
          (name, idx) => name !== "base" && idx <= widest && breakpointQuery(name) === query,
        );
      },
      addEventListener: (_: string, listener: () => void) => void Screen.#listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => void Screen.#listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
  }

  static turn(at: TailwindBreakpoint | "base") {
    Screen.#at = at;
    for (const listener of [...Screen.#listeners]) listener();
  }

  static get listenerNum() {
    return Screen.#listeners.size;
  }

  static restore() {
    Screen.#listeners.clear();
    window.matchMedia = Screen.#original;
  }
}

const settled = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const refreshed: unknown[] = [];

beforeAll(() => {
  setTestEnv("breakpointtest");
  process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  //? happy-dom keeps no cookie for `about:blank`, and a `Secure` one only under https.
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("https://example.test/en");
  const idle = () => {};
  router.init({
    type: "csr",
    lang: "en",
    router: { push: idle, replace: idle, back: idle, refresh: (options) => void refreshed.push(options) },
  });
});

describe("BreakpointWatch", () => {
  afterEach(() => {
    refreshed.length = 0;
    Screen.restore();
  });

  test("leaves the screen's breakpoint in the cookie and asks nothing of a route drawn for it", async () => {
    Screen.install("lg");
    const unmount = mount(<BreakpointWatch drawn={{ md: true }} scope="page" />);
    await settled();
    expect(getCookie(ScreenBreakpoint.cookie)).toBe("lg");
    expect(refreshed).toEqual([]);
    unmount();
    expect(Screen.listenerNum).toBe(0);
  });

  test("asks for a route drawn for another width once, and again when the screen crosses its breakpoint", async () => {
    Screen.install("base");
    const unmount = mount(<BreakpointWatch drawn={{ md: true }} scope="page" />);
    await settled();
    expect(getCookie(ScreenBreakpoint.cookie)).toBe("base");
    expect(refreshed).toEqual([{ scope: "page" }]);

    act(() => Screen.turn("sm"));
    await settled();
    expect(refreshed).toEqual([{ scope: "page" }, { scope: "page" }]);

    unmount();
    const unmountDrawn = mount(<BreakpointWatch drawn={{ md: false }} scope="page" />);
    await settled();
    expect(refreshed).toHaveLength(2);
    act(() => Screen.turn("md"));
    await settled();
    expect(getCookie(ScreenBreakpoint.cookie)).toBe("md");
    expect(refreshed).toHaveLength(3);
    unmountDrawn();
  });

  test("sends one refresh over the layouts when a layout and its page were both drawn for another width", async () => {
    Screen.install("base");
    const unmount = mount(
      <>
        <BreakpointWatch drawn={{ md: true }} scope="all" />
        <BreakpointWatch drawn={{ lg: true }} scope="page" />
      </>,
    );
    await settled();
    expect(refreshed).toEqual([{ scope: "all" }]);
    unmount();
  });

  test("sleeps with a parked page and looks again when it is shown", async () => {
    Screen.install("base");
    const at = (activity: "hidden" | "current") => (
      <pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
        <BreakpointWatch drawn={{ md: true }} scope="page" />
      </pageActivityContext.Provider>
    );
    const unmountParked = mount(at("hidden"));
    await settled();
    expect(refreshed).toEqual([]);
    expect(Screen.listenerNum).toBe(0);
    unmountParked();

    const unmountShown = mount(at("current"));
    await settled();
    expect(refreshed).toEqual([{ scope: "page" }]);
    unmountShown();
  });
});
