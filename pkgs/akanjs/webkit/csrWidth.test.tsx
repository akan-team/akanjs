import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { installMockHost } from "@akanjs/native/core/testing";
import { act } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { CsrKeptLayout } from "./CsrKeptLayout";

let { client, drawnWithin, mountFrame } = {} as CsrFrame;
let CsrSlide: typeof import("./csrSlide").CsrSlide;
let play: Mock<typeof CsrSlide.play>;
const load = csrFrameOf((frame) => {
  ({ client, drawnWithin, mountFrame } = frame);
});
beforeAll(async () => {
  await load();
  ({ CsrSlide } = await import("./csrSlide"));
});
beforeEach(() => {
  window.dispatchEvent(new Event("pointerdown"));
  play = spyOn(CsrSlide, "play");
});
afterEach(() => void play.mockRestore());

const PHONE = 390;
const WIDE = 1280;
const byWidth = { transition: { base: "stack", lg: "none" }, gesture: true, cache: false } as const;
const plain = { transition: "none", gesture: false, cache: false } as const;
const homeAnd = (...screens: Screen[]): Screen[] => [{ segment: "home", config: plain }, ...screens];
const detail: Screen = { segment: "detail", config: byWidth };

const press = (move: () => unknown) => act(async () => void VisitorMove.make(() => void move()));
type Frame = ReturnType<CsrFrame["mountFrame"]>;
const shown = ({ seen }: Frame) => {
  if (!seen.latest) throw new Error("the frame did not render");
  return seen.latest;
};
const motion = (frame: Frame) => {
  const { location } = shown(frame);
  return { moves: CsrSlide.motionOf(location), swipesBack: CsrSlide.swipesBack(location) };
};
const openedAt = async (width: number, screens = homeAnd(detail)) => {
  const frame = mountFrame("/en/home", screens);
  frame.turnTo(width);
  await drawnWithin(100);
  return frame;
};
const goTo = async (frame: Frame, path: string, width?: number) => {
  if (width) frame.turnTo(width);
  await press(() => client.router.push(path));
  await drawnWithin(700);
  expect(frame.text()).toBe(path.slice(1));
};
const goBack = async (frame: Frame) => {
  play.mockClear();
  await press(() => client.router.back());
  await drawnWithin(1000);
};

describe("a page whose transition follows the width", () => {
  test("slides in on a phone, and is switched in place on a wide window", async () => {
    const frame = await openedAt(PHONE);
    await goTo(frame, "/detail");
    expect(play).toHaveBeenCalledTimes(1);
    expect(motion(frame)).toEqual({ moves: "stack", swipesBack: true });
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 1]);

    play.mockClear();
    await goTo(frame, "/detail", WIDE);
    expect(play).not.toHaveBeenCalled();
    expect(motion(frame)).toEqual({ moves: "none", swipesBack: false });
  });

  test("one that slid in leaves in place once the window is wide", async () => {
    const frame = await openedAt(PHONE);
    await goTo(frame, "/detail");
    frame.turnTo(WIDE);
    expect(motion(frame)).toEqual({ moves: "none", swipesBack: false });
    expect(Object.keys(shown(frame).pageBind())).toHaveLength(0);
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 0]);
  });

  test("one that came in place slides out, and swipes back, once the window is narrow", async () => {
    const frame = await openedAt(WIDE);
    await goTo(frame, "/detail");
    frame.turnTo(PHONE);
    expect(play).not.toHaveBeenCalled();
    expect(motion(frame)).toEqual({ moves: "stack", swipesBack: true });
    expect(Object.keys(shown(frame).pageBind())).not.toHaveLength(0);
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 1]);
  });

  test("goes on as it began when the window is turned while it slides in", async () => {
    const frame = await openedAt(PHONE);
    await press(() => client.router.push("/detail"));
    await drawnWithin(200);
    expect([shown(frame).phase, play.mock.calls.length]).toEqual(["transitioning", 1]);
    frame.turnTo(WIDE);
    expect(motion(frame).moves).toBe("stack");
    await drawnWithin(600);
    expect([shown(frame).phase, motion(frame).moves]).toEqual(["idle", "none"]);
  });

  test("goes on as it began when the window is turned while it slides away", async () => {
    const frame = await openedAt(PHONE);
    await goTo(frame, "/detail");
    await press(() => client.router.back());
    await drawnWithin(50);
    frame.turnTo(WIDE);
    expect([frame.text(), motion(frame).moves]).toEqual(["detail", "stack"]);
    await drawnWithin(1000);
    expect(frame.text()).toBe("home");
  });

  test("is not slid in when the window is turned while the page before it waits for it", async () => {
    const frame = await openedAt(WIDE, homeAnd({ ...detail, drawsAfterMs: 800 }));
    await press(() => client.router.push("/detail"));
    await drawnWithin(200);
    frame.turnTo(PHONE);
    expect(frame.text()).toBe("home");
    await drawnWithin(1000);
    expect([frame.text(), play.mock.calls.length]).toEqual(["detail", 0]);
    expect(motion(frame).moves).toBe("stack");
  });

  test("a tab that took its place leaves as it would at the width of then", async () => {
    const frame = await openedAt(PHONE, homeAnd(detail, { segment: "tab", config: plain }));
    await goTo(frame, "/detail");
    await press(() => client.router.replace("/tab"));
    await drawnWithin(700);
    expect(motion(frame)).toEqual({ moves: "stack", swipesBack: true });
    frame.turnTo(WIDE);
    expect(motion(frame)).toEqual({ moves: "none", swipesBack: false });
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 0]);
  });

  test("a tab that took its place on a wide window swipes back on a narrow one", async () => {
    const frame = await openedAt(WIDE, homeAnd(detail, { segment: "tab", config: plain }));
    await goTo(frame, "/detail");
    await press(() => client.router.replace("/tab"));
    await drawnWithin(700);
    expect(motion(frame).moves).toBe("none");
    frame.turnTo(PHONE);
    expect(motion(frame)).toEqual({ moves: "stack", swipesBack: true });
  });

  test("a kept page (cache) is asked by the width of the visit, not of the first one", async () => {
    const kept: Screen = { segment: "detail", config: { ...byWidth, cache: true } };
    const frame = await openedAt(WIDE, homeAnd(kept));
    await goTo(frame, "/detail");
    await goBack(frame);
    await goTo(frame, "/detail", PHONE);
    expect(play).toHaveBeenCalledTimes(1);
    await goBack(frame);
    play.mockClear();
    await goTo(frame, "/detail", WIDE);
    expect(play).not.toHaveBeenCalled();
  });

  test("the browser's forward to it moves by the width of then", async () => {
    const frame = await openedAt(WIDE);
    await goTo(frame, "/detail");
    await goBack(frame);
    frame.turnTo(PHONE);
    await act(async () => void window.history.forward());
    await drawnWithin(1000);
    expect([frame.text(), play.mock.calls.length]).toEqual(["detail", 1]);
  });
});

describe("Android's swipe back", () => {
  test("given up after the window was turned leaves the page where it was, not where the finger had it", async () => {
    const host = installMockHost({
      platform: "android",
      plugins: {
        app: {
          methods: { exit: () => undefined, setBackEnabled: () => undefined },
          events: ["urlOpen", "backButton", "backProgress"],
        },
        "app-state": { methods: {}, events: ["change", "memoryWarning"] },
      },
    });
    window.__AKAN_MOBILE_TARGET__ = { name: "test", indexPath: "/home" };
    try {
      const frame = await openedAt(PHONE);
      await goTo(frame, "/detail");
      const swipe = (phase: "progressed" | "cancelled", progress: number) =>
        act(async () => void host.emit("app", "backProgress", { phase, progress, swipeEdge: "left" }));
      await swipe("progressed", 0.4);
      expect(shown(frame).transUnit.goal).toBeGreaterThan(100);
      frame.turnTo(WIDE);
      await swipe("cancelled", 0);
      frame.turnTo(PHONE);
      expect([motion(frame).moves, shown(frame).transUnit.goal]).toEqual(["stack", 0]);
    } finally {
      delete window.__AKAN_MOBILE_TARGET__;
      host.uninstall();
    }
  });
});

describe("under a layout that keeps", () => {
  const screens: Screen[] = [
    { segment: "home", config: plain, isKept: true },
    { segment: "detail", config: byWidth, isKept: true },
  ];
  const nodes = (frame: Frame) =>
    CsrKeptLayout.nodesOf(shown(frame).stackEntries).map((node) =>
      node.kind === "kept" ? node.entries.map(({ location }) => location.pathname) : node.lead.location.pathname,
    );

  test("a page drawn beside the others stays with them when the window is turned, and leaves in place", async () => {
    const frame = await openedAt(WIDE, screens);
    await goTo(frame, "/detail");
    const beside = nodes(frame);
    expect(beside).toHaveLength(1);
    frame.turnTo(PHONE);
    expect(nodes(frame)).toEqual(beside);
    expect(motion(frame)).toEqual({ moves: "none", swipesBack: false });
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 0]);
  });

  test("a tab that takes the place of a page drawn beside the others is drawn there too", async () => {
    const tab: Screen = { segment: "tab", config: plain, isKept: true };
    const frame = await openedAt(WIDE, [...screens, tab]);
    await goTo(frame, "/detail");
    expect(nodes(frame)).toHaveLength(1);
    frame.turnTo(PHONE);
    await press(() => client.router.replace("/tab"));
    await drawnWithin(700);
    expect(nodes(frame)).toEqual([["/en/home", "/en/tab"]]);
    expect(motion(frame)).toEqual({ moves: "none", swipesBack: false });
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 0]);
  });

  test("a page that slid in keeps its own chain on a wide window", async () => {
    const frame = await openedAt(PHONE, screens);
    await goTo(frame, "/detail");
    const apart = nodes(frame);
    expect(apart).toHaveLength(2);
    frame.turnTo(WIDE);
    expect(nodes(frame)).toEqual(apart);
    await goBack(frame);
    expect([frame.text(), play.mock.calls.length]).toEqual(["home", 0]);
    await goTo(frame, "/detail");
    expect(nodes(frame)).toHaveLength(1);
  });

  test("a page left and opened again by the browser's forward takes its place by the width of then", async () => {
    const frame = await openedAt(WIDE, screens);
    await goTo(frame, "/detail");
    expect(nodes(frame)).toHaveLength(1);
    await goBack(frame);
    expect(nodes(frame)).toHaveLength(1);
    frame.turnTo(PHONE);
    play.mockClear();
    await act(async () => void window.history.forward());
    await drawnWithin(1000);
    expect([frame.text(), nodes(frame).length, play.mock.calls.length]).toEqual(["detail", 2, 1]);
  });

  test("a kept page (cache) drawn beside the others is switched in place on a phone too", async () => {
    const [home, page] = screens;
    const frame = await openedAt(WIDE, [home, { ...page, config: { ...byWidth, cache: true } }]);
    await goTo(frame, "/detail");
    expect(nodes(frame)).toHaveLength(1);
    await goBack(frame);
    await goTo(frame, "/detail", PHONE);
    expect([nodes(frame).length, play.mock.calls.length, motion(frame).moves]).toEqual([1, 0, "none"]);
  });

  test("so is one a link opened again because the page before it meant to leave", async () => {
    const [home, page] = screens;
    const frame = await openedAt(WIDE, [home, { ...page, drawsAfterMs: 100, config: { ...byWidth, cache: true } }]);
    await act(async () => {
      client.router.enterDeepLink("/detail");
      client.router.replace("/elsewhere");
    });
    await drawnWithin(700);
    expect([frame.text(), nodes(frame).length]).toEqual(["detail", 1]);
    frame.turnTo(PHONE);
    expect(motion(frame)).toEqual({ moves: "none", swipesBack: false });
  });
});
