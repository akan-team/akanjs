import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act, useState } from "react";
import { PendingNavigation } from "../client/pendingNavigation";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";

let { client, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
let CsrLazyRoute: typeof import("./CsrLazyRoute").CsrLazyRoute;
let st: typeof import("akanjs/store").st;
const load = csrFrameOf((frame) => {
  ({ client, drawnWithin, elapse, mountFrame } = frame);
});
beforeAll(async () => {
  await load();
  ({ CsrLazyRoute } = await import("./CsrLazyRoute"));
  ({ st } = await import("akanjs/store"));
});
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

const go = (move: () => unknown) => act(async () => void move());
const press = (move: () => unknown) => go(() => VisitorMove.make(() => void move()));
/** What a page does by itself: a replace is made a turn later. */
const rewrite = async (href: string) => {
  await go(() => client.router.replace(href, { shallow: true }));
  await elapse(1);
};
const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

type Frame = ReturnType<CsrFrame["mountFrame"]>;
const shown = ({ seen }: Frame) => {
  if (!seen.latest) throw new Error("the frame did not render");
  return seen.latest;
};
const under = ({ container }: Frame) => container.querySelector('[data-page-type="prev"]')?.textContent;
/** Where the visitor is once `router.navigation()` says the last move is made. */
const landing = () => {
  const seen: { at?: string } = {};
  void client.router.navigation().then(() => {
    seen.at = window.location.pathname;
  });
  return seen;
};

/** A page that shows its own query, a field, and how often it was mounted. */
const formOf = (segment: string, screen: Partial<Screen> = {}) => {
  let mounts = 0;
  const Body = () => {
    const { location } = client.usePathCtx();
    const [mount] = useState(() => ++mounts);
    return (
      <main>
        {[segment, mount, location.search].filter(Boolean).join(" ")}
        <input />
      </main>
    );
  };
  return { segment, draw: () => <Body />, ...screen } satisfies Screen;
};

const home: Screen = { segment: "home" };
const list = (screen?: Partial<Screen>) => formOf("list", { transition: "stack", ...screen });
const room: Screen = { segment: "room", transition: "stack" };
const desk: Screen = { segment: "desk", transition: "stack" };

/** The list, slid in over the home page. */
const onList = async (...screens: Screen[]) => {
  const frame = mountFrame("/en/home", [home, ...screens]);
  await drawnWithin(100);
  await press(() => client.router.push("/list"));
  await drawnWithin(700);
  expect(frame.text()).toContain("list 1");
  return frame;
};
const slidesIn = async (path: string) => {
  await press(() => client.router.push(path));
  await elapse(150);
  expect(address()).toBe(`/en${path}`);
};

describe("a page that slides in", () => {
  test("slides over the page it leaves, which stays drawn under it", async () => {
    const frame = await onList(list(), room);
    await slidesIn("/room");
    expect([shown(frame).phase, under(frame)]).toEqual(["transitioning", "list 1"]);
  });

  test("waits a moment for its bars and has them as the slide begins, one switched in place as it is shown", async () => {
    for (const transition of ["stack", "none"] as const) {
      const frame = await onList(list(), { ...room, transition, drawsAfterMs: transition === "none" ? 100 : 0 });
      await press(() => client.router.push("/room"));
      await elapse(48);
      expect(address()).toBe("/en/list");
      const bar = { type: "topInset", scope: "page", source: "navbar", height: 56 } as const;
      await act(async () => void shown(frame).registerFrameSlot("/:lang/room", bar, "pending"));
      await drawnWithin(150);
      const barHeight = () => shown(frame).location.pathRoute.pageState.topInset;
      expect([address(), barHeight()]).toEqual(["/en/room", 56]);
      await drawnWithin(700);
      expect(barHeight()).toBe(56);
      sessionStorage.clear();
    }
  });

  test("leaves the page before it where it was scrolled to", async () => {
    const frame = await onList(list(), room);
    const scroller = document.createElement("div");
    scroller.scrollTop = 120;
    shown(frame).pageContentRef.current = scroller;
    await press(() => client.router.push("/room"));
    await drawnWithin(700);
    expect(scroller.scrollTop).toBe(0);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect(scroller.scrollTop).toBe(120);
  });

  test("opens a page read before where it was left, and at its top when the move says so", async () => {
    const frame = await onList(list(), room);
    const scroller = document.createElement("div");
    shown(frame).pageContentRef.current = scroller;
    const readAgain = async (options?: { scrollToTop: boolean }) => {
      scroller.scrollTop = 120;
      await press(() => client.router.push("/room"));
      await drawnWithin(700);
      await press(() => client.router.push("/list", options));
      await drawnWithin(700);
      return scroller.scrollTop;
    };
    expect([await readAgain(), await readAgain({ scrollToTop: true })]).toEqual([120, 0]);
  });

  test("does not slide over itself when only its query changes", async () => {
    const frame = await onList(list());
    const phases = new Set<string>();
    await press(() => client.router.push("/list?day=2"));
    for (let turn = 0; turn < 20; turn += 1) {
      phases.add(shown(frame).phase);
      await elapse(25);
    }
    expect([[...phases], frame.text(), address()]).toEqual([["idle"], "list 1 day=2", "/en/list?day=2"]);
    expect(frame.stack()).toEqual(["/en/home", "/en/list"]);
  });

  test("shows as one on its way unless the stack holds it or it draws as it mounts", async () => {
    await onList(list(), { ...room, cache: true }, { ...desk, sync: true });
    const isShownOnItsWay = async (path: string) => {
      await press(() => client.router.push(path));
      const isWaiting = !!PendingNavigation.get();
      await drawnWithin(700);
      return isWaiting;
    };
    expect([await isShownOnItsWay("/room"), await isShownOnItsWay("/desk"), await isShownOnItsWay("/room")]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("the keyboard, as a page is about to move", () => {
  let frame: Frame;
  let device: typeof client.Device.instance = null;
  beforeEach(() => {
    device = client.Device.instance;
  });
  afterEach(() => {
    client.Device.instance = device;
    frame.container.remove();
  });
  const closingFor = (ms: number) => {
    const hideKeyboard = () => new Promise<void>((resolve) => setTimeout(resolve, ms));
    client.Device.instance = { hideKeyboard } as never;
  };
  const writing = () => {
    document.body.append(frame.container);
    const field = frame.container.querySelector<HTMLInputElement>('[data-page-type="current"] input');
    field?.focus();
    expect(document.activeElement).toBe(field);
    return () => document.activeElement === field && !!field?.isConnected;
  };

  test("is let go of by a page that slides in", async () => {
    frame = await onList(list(), room);
    const isWriting = writing();
    await slidesIn("/room");
    expect([isWriting(), under(frame)]).toEqual([false, "list 1"]);
  });

  test("is let go of before the page written in slides away, by the app's back and by the browser's", async () => {
    for (const leave of [() => client.router.back(), () => window.history.back()]) {
      frame = await onList(list());
      const isWriting = writing();
      await press(leave);
      await elapse(50);
      expect([isWriting(), frame.text()]).toEqual([false, "list 1"]);
      await drawnWithin(1000);
      expect(frame.text()).toBe("home");
      frame.container.remove();
      sessionStorage.clear();
    }
  });

  test("is let go of by the browser's forward to a page that slides", async () => {
    frame = mountFrame("/en/form", [formOf("form"), room]);
    await drawnWithin(100);
    await press(() => client.router.push("/room"));
    await drawnWithin(700);
    await press(() => client.router.back());
    await drawnWithin(1000);
    const isWriting = writing();
    await press(() => window.history.forward());
    await elapse(5);
    expect(isWriting()).toBe(false);
    await drawnWithin(1000);
    expect(frame.text()).toBe("room");
  });

  test("is put away by a back that moves nothing, too", async () => {
    frame = mountFrame("/en/home", [home, formOf("form")]);
    await drawnWithin(100);
    await press(() => client.router.push("/form"));
    await drawnWithin(200);
    await act(async () => void st.do.setKeyboardHeight(300));
    expect(shown(frame).frameLayout?.keyboard.visible).toBe(true);
    await press(() => client.router.back());
    await drawnWithin(200);
    expect([frame.text(), st.get().keyboardHeight]).toEqual(["home", 0]);
  });

  test("still closing, a back leaves the visitor on the page they were on", async () => {
    frame = await onList(list(), room);
    closingFor(300);
    await press(() => client.router.push("/room"));
    await elapse(150);
    expect(address()).toBe("/en/list");
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([address(), frame.text(), frame.stack()]).toEqual(["/en/list", "list 1", ["/en/home", "/en/list"]]);
  });

  test("still closing, the page left may write its address, and slides away with it", async () => {
    frame = await onList(list(), room);
    closingFor(300);
    await press(() => client.router.push("/room"));
    await elapse(150);
    await rewrite("/list?tab=2");
    await elapse(250);
    expect([shown(frame).phase, address(), under(frame)]).toEqual(["transitioning", "/en/room", "list 1 tab=2"]);
  });
});

describe("a move made while another page slides in", () => {
  const screens = [list(), room, desk];

  test("is made once: the page after it is not followed by it again", async () => {
    const frame = mountFrame("/en/home", [home, ...screens]);
    await drawnWithin(100);
    await slidesIn("/list");
    await press(() => client.router.push("/room"));
    await drawnWithin(1500);
    await press(() => client.router.push("/desk"));
    await drawnWithin(1500);
    expect(frame.stack()).toEqual(["/en/home", "/en/list", "/en/room", "/en/desk"]);
  });

  test("a push whose page sends the visitor on is still a push, and both are made with the last", async () => {
    const frame = mountFrame("/en/home", [home, ...screens]);
    await drawnWithin(100);
    await slidesIn("/list");
    await go(() => client.router.push("/room"));
    const pushed = landing();
    await go(() => client.router.replace("/desk"));
    const sentOn = landing();
    await elapse(100);
    expect([pushed.at, sentOn.at]).toEqual([undefined, undefined]);
    await drawnWithin(1500);
    expect([pushed.at, sentOn.at]).toEqual(["/en/desk", "/en/desk"]);
    expect(frame.stack()).toEqual(["/en/home", "/en/list", "/en/desk"]);
  });

  test("by the page itself, over a press, is made with that press", async () => {
    mountFrame("/en/home", [home, ...screens]);
    await drawnWithin(100);
    await slidesIn("/list");
    await press(() => client.router.push("/room"));
    await go(() => client.router.replace("/desk"));
    const own = landing();
    await elapse(100);
    expect(own.at).toBeUndefined();
    await drawnWithin(1500);
    expect(own.at).toBe("/en/room");
  });

  test("moves as the page it leaves does at the width the window has by then", async () => {
    const byWidth = { transition: { base: "stack", lg: "none" }, gesture: true, cache: false } as const;
    const frame = mountFrame("/en/home", [home, { ...list(), config: byWidth }, room]);
    frame.turnTo(390);
    await drawnWithin(100);
    await slidesIn("/list");
    frame.turnTo(1280);
    await go(() => client.router.replace("/room"));
    const phases = [shown(frame).phase];
    for (let turn = 0; turn < 60; turn += 1) {
      await elapse(25);
      if (phases.at(-1) !== shown(frame).phase) phases.push(shown(frame).phase);
    }
    expect([frame.text(), frame.stack()]).toEqual(["room", ["/en/home", "/en/room"]]);
    expect(phases.filter((phase) => phase === "transitioning")).toHaveLength(1);
  });
});

describe("a page that writes its own address while another is on its way", () => {
  test("shows by it at once, and the page pressed still opens", async () => {
    const frame = await onList(list(), { segment: "late", drawsAfterMs: 500 });
    await press(() => client.router.push("/late"));
    await drawnWithin(100);
    await rewrite("/list?tab=2");
    expect([frame.text(), address()]).toEqual(["list 1 tab=2", "/en/list?tab=2"]);
    await rewrite("/list?tab=2");
    await drawnWithin(1000);
    expect([frame.text(), frame.stack()]).toEqual(["late", ["/en/home", "/en/list", "/en/late"]]);
  });

  test("leaves the page pressed as it slid in shown as on its way", async () => {
    mountFrame("/en/home", [home, list(), room]);
    await drawnWithin(100);
    await slidesIn("/list");
    await press(() => client.router.push("/room"));
    await rewrite("/list?tab=2");
    expect(PendingNavigation.get()).toBe("http://localhost/en/room");
    await drawnWithin(1500);
    expect(address()).toBe("/en/room");
  });
});

describe("a page switched in place", () => {
  test("is what `router.navigation()` waits for", async () => {
    mountFrame("/en/home", [home, { segment: "late", drawsAfterMs: 200 }]);
    await drawnWithin(100);
    await press(() => client.router.push("/late"));
    const landed = landing();
    await drawnWithin(100);
    expect(landed.at).toBeUndefined();
    await drawnWithin(300);
    expect(landed.at).toBe("/en/late");
  });

  test("kept by its route (cache) opens at the address asked for, not the one it was read at", async () => {
    const frame = mountFrame("/en/home", [home, { segment: "news", cache: true }]);
    await drawnWithin(100);
    await press(() => client.router.push("/news#first"));
    await drawnWithin(200);
    await press(() => client.router.push("/home"));
    await drawnWithin(200);
    await press(() => client.router.push("/news#second"));
    await drawnWithin(200);
    expect([address(), shown(frame).location.hash]).toEqual(["/en/news#second", "second"]);
    await press(() => client.router.push("/home"));
    await drawnWithin(200);
    await press(() => shown(frame).router.push("/ko/news#second"));
    await drawnWithin(200);
    expect([address(), shown(frame).location.pathname]).toEqual(["/ko/news#second", "/ko/news"]);
  });

  test("passed over before it was drawn is waited for when it is asked for again, and is at hand once it was shown", async () => {
    for (const [transition, isWaitedFor] of [
      ["none", true],
      ["stack", false],
    ] as const) {
      const late: Screen = { segment: "late", transition, cache: true, drawsAfterMs: 500 };
      const frame = mountFrame("/en/home", [home, late]);
      await drawnWithin(100);
      await press(() => client.router.push("/late"));
      await drawnWithin(50);
      await press(() => client.router.back());
      await press(() => client.router.push("/late"));
      await drawnWithin(50);
      expect([frame.text(), !!PendingNavigation.get()]).toEqual(["home", isWaitedFor]);
      await drawnWithin(1000);
      expect(frame.text()).toBe("late");
      await press(() => client.router.push("/home"));
      await drawnWithin(200);
      await press(() => client.router.replace("/late"));
      await elapse(1);
      expect([frame.text(), PendingNavigation.get()]).toEqual(["late", null]);
      sessionStorage.clear();
    }
  });
});

describe("a deep link over the pages it lays", () => {
  const screens = [home, list(), room, { segment: "thread", transition: "stack" }, desk] satisfies Screen[];
  const stackOn = { room: "list", thread: "room" };

  test("opened as the app starts keeps the page it started on when that is the lowest of them", async () => {
    const frame = mountFrame("/en/list", [list(), room], { stackOn });
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room", { resetStack: true }));
    await drawnWithin(1500);
    expect([frame.text(), frame.stack()]).toEqual(["room", ["/en/list", "/en/room"]]);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect(frame.text()).toBe("list 1");
  });

  test("reads their code ahead, once nothing else is waited for", async () => {
    const warm = spyOn(CsrLazyRoute, "warm");
    mountFrame("/en/home", screens, { stackOn });
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/thread"));
    await drawnWithin(1500);
    const warmed = warm.mock.calls.map(([route, priority]) => [(route as { path?: string } | null)?.path, priority]);
    warm.mockRestore();
    expect(warmed).toEqual([
      ["/:lang/list", "low"],
      ["/:lang/room", "low"],
    ]);
  });

  test("gives each of them an entry of the browser's, so its back walks through them", async () => {
    const frame = mountFrame("/en/home", screens, { stackOn });
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/thread", { resetStack: true }));
    await drawnWithin(1500);
    const walked = [];
    for (let step = 0; step < 2; step += 1) {
      await press(() => window.history.back());
      await drawnWithin(1000);
      walked.push([address(), frame.text(), shown(frame).history.current.idx]);
    }
    expect(walked).toEqual([
      ["/en/room", "room", 1],
      ["/en/list", expect.stringContaining("list"), 0],
    ]);
  });

  test("whose page sends the visitor on keeps them under the page it leads to", async () => {
    const guard = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      client.router.replace("/desk");
    };
    const frame = mountFrame("/en/home", [home, list(), { ...room, guard }, desk], { stackOn });
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    await drawnWithin(2000);
    expect([frame.text(), frame.stack()]).toEqual(["desk", ["/en/home", "/en/list", "/en/desk"]]);
  });
});
