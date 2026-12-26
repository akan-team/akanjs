import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act, useEffect, useState } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";

let { client, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, drawnWithin, elapse, mountFrame } = frame);
  }),
);
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

const go = (move: () => unknown) => act(async () => void move());
const press = (move: () => unknown) => go(() => VisitorMove.make(() => void move()));

/** Guards that answer at once, until the test holds them; each then waits for its own answer. */
const heldGuard = () => {
  const waiting: ((leave?: () => void) => void)[] = [];
  let isHeld = false;
  let asks = 0;
  return {
    guard: async () => {
      asks += 1;
      if (!isHeld) return;
      const leave = await new Promise<(() => void) | undefined>((answer) => waiting.push(answer));
      leave?.();
    },
    asks: () => asks,
    waits: () => waiting.length,
    hold: () => {
      isHeld = true;
    },
    answer: async (leave?: () => void) => {
      isHeld = false;
      await act(async () => {
        for (const answer of waiting.splice(0)) answer(leave);
      });
    },
  };
};

type HeldGuard = ReturnType<typeof heldGuard>;

/** A page that counts its mounts and does something of its own each time it comes to the front. */
const pageOf = (segment: string, onFront: (search: string) => void, screen: Partial<Screen> = {}) => {
  const mounts: number[] = [];
  const activities: string[] = [];
  const Body = () => {
    const { location } = client.usePathCtx();
    const { activity } = client.usePageActivityState();
    const [mountId] = useState(() => mounts.push(mounts.length + 1));
    useEffect(() => {
      activities.push(activity);
      if (activity === "current") onFront(location.search);
    }, [activity, location.search]);
    return <main>{`${segment} ${mountId}`}</main>;
  };
  return { mounts, activities, screen: { segment, draw: () => <Body />, ...screen } satisfies Screen };
};

const address = () => `${window.location.pathname}${window.location.search}`;

describe("a move the page makes while its own guard is asked", () => {
  const opened = async (
    onFront: (search: string) => void,
    layout: Pick<HeldGuard, "guard">,
    page?: Pick<Screen, "guard">,
  ) => {
    const room = pageOf("room", onFront, {
      search: "from",
      cache: true,
      layoutGuard: layout.guard,
      guard: page?.guard,
    });
    const frame = mountFrame("/en/room", [room.screen, { segment: "desk" }, { segment: "signin" }]);
    await drawnWithin(100);
    await go(() => client.router.push("/desk"));
    await drawnWithin(500);
    return { room, frame };
  };
  const cleanAddress = (search: string) => {
    if (search.includes("from=")) client.router.replace("/room", { shallow: true, scrollToTop: false });
  };

  test("cleaning the address leaves the page as it stands, and its guard is not asked again", async () => {
    const layout = heldGuard();
    const { room, frame } = await opened(cleanAddress, layout);
    const asksBefore = layout.asks();
    layout.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(500);
    expect([frame.text(), address(), layout.waits()]).toEqual(["room 1", "/en/room", 1]);

    await layout.answer();
    await elapse(50);
    expect(frame.text()).toBe("room 1");
    await drawnWithin(500);
    expect([frame.text(), room.mounts.length, layout.asks() - asksBefore]).toEqual(["room 1", 1, 1]);
  });

  test("cleaning it while the layout's guard and then the page's wait keeps the page too", async () => {
    const [layout, page] = [heldGuard(), heldGuard()];
    const { room, frame } = await opened(cleanAddress, layout, page);
    layout.hold();
    page.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(500);
    await layout.answer();
    await drawnWithin(300);
    expect([frame.text(), page.waits()]).toEqual(["room 1", 1]);
    await page.answer();
    await drawnWithin(500);
    expect([frame.text(), room.mounts.length, address()]).toEqual(["room 1", 1, "/en/room"]);
  });

  test("a guard that reads the query is not asked about the address the page no longer has", async () => {
    const layout = heldGuard();
    const asked: string[] = [];
    const guard = async ({ from }: { from?: string | null }) => void asked.push(from ?? "none");
    const { frame } = await opened(cleanAddress, layout, { guard });
    asked.length = 0;
    layout.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(500);
    await layout.answer();
    await drawnWithin(500);
    expect([frame.text(), asked]).toEqual(["room 1", ["none"]]);
  });

  test("a guard that refuses after the address was cleaned still sends the visitor on", async () => {
    const layout = heldGuard();
    const { frame } = await opened(cleanAddress, layout);
    layout.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(500);
    await layout.answer(() => client.router.redirect("/signin"));
    await drawnWithin(500);
    expect([address(), frame.text()]).toEqual(["/en/signin", "signin"]);
    expect(frame.stack()).toEqual(["/en/room", "/en/desk", "/en/signin"]);
  });

  test("a guard that sends its own page to another query draws the page it asked for", async () => {
    const layout = heldGuard();
    const { frame } = await opened(() => {}, layout);
    layout.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(300);
    await layout.answer(() => client.router.redirect("/room?from=guard"));
    await drawnWithin(500);
    expect([address(), frame.text().startsWith("room")]).toEqual(["/en/room?from=guard", true]);
  });

  test("another query of the page, not shallow, asks the guard again with the page in place", async () => {
    const layout = heldGuard();
    const { room, frame } = await opened(
      (search) => void (search.includes("from=") && client.router.replace("/room")),
      layout,
    );
    layout.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(500);
    await layout.answer();
    await elapse(50);
    expect(frame.text()).toBe("room 1");
    await drawnWithin(500);
    expect([frame.text(), room.mounts.length, address()]).toEqual(["room 1", 1, "/en/room"]);
  });

  test("a push elsewhere is made, and the page is as it was on the way back", async () => {
    const layout = heldGuard();
    const { room, frame } = await opened(
      (search) => void (search.includes("from=") && client.router.push("/desk")),
      layout,
    );
    layout.hold();
    await go(() => client.router.push("/room?from=push"));
    await drawnWithin(500);
    expect([address(), frame.text()]).toEqual(["/en/desk", "desk"]);
    await layout.answer();
    await drawnWithin(300);
    expect(address()).toBe("/en/desk");
    expect(room.mounts.length).toBe(1);
  });
});

describe("a rewrite of the page on screen while another page is on its way", () => {
  test("does not take the place of the page that was pressed", async () => {
    const home = pageOf("home", () => {});
    const frame = mountFrame("/en/home?from=push", [home.screen, { segment: "room", drawsAfterMs: 300 }]);
    await drawnWithin(100);
    await press(() => client.router.push("/room"));
    await elapse(50);
    await go(() => client.router.replace("/home", { shallow: true, scrollToTop: false }));
    await elapse(20);
    expect(address()).toBe("/en/home");
    await drawnWithin(800);
    expect([address(), frame.text(), home.mounts.length]).toEqual(["/en/room", "room", 1]);
    expect(frame.stack()).toEqual(["/en/home", "/en/room"]);
    expect(frame.seen.latest?.history.current.locations[0].href).toBe("/en/home");
  });

  test("does not when the page slides in either", async () => {
    const home = pageOf("home", () => {});
    const frame = mountFrame("/en/home?from=push", [home.screen, { segment: "room", transition: "stack" }]);
    await drawnWithin(100);
    await go(() => {
      VisitorMove.make(() => void client.router.push("/room"));
      client.router.replace("/home", { shallow: true, scrollToTop: false });
    });
    await drawnWithin(1200);
    expect([address(), frame.text(), home.mounts.length]).toEqual(["/en/room", "room", 1]);
    expect(frame.seen.latest?.history.current.locations.map(({ href }) => href)).toEqual(["/en/home", "/en/room"]);
  });

  test("made by the page on its way, of its own address, opens that page once and under one entry", async () => {
    let mounts = 0;
    const Room = () => {
      const { location } = client.usePathCtx();
      const [mountId] = useState(() => (mounts += 1));
      useEffect(() => {
        if (location.search.includes("from=")) void client.router.replace("/room", { shallow: true });
      }, [location.search]);
      return <main>{`room ${mountId}`}</main>;
    };
    const frame = mountFrame("/en/home", [
      { segment: "home" },
      { segment: "room", search: "from", transition: "stack", draw: () => <Room /> },
    ]);
    await drawnWithin(100);
    await press(() => client.router.push("/room?from=push"));
    await drawnWithin(1500);
    expect([address(), frame.text(), mounts]).toEqual(["/en/room", "room 1", 1]);
    expect(frame.stack()).toEqual(["/en/home", "/en/room"]);
  });
});

describe("a press while a page slides in", () => {
  const sliding = async (onFront: () => void) => {
    const list = pageOf("list", onFront, { transition: "stack" });
    const frame = mountFrame("/en/home", [
      { segment: "home" },
      list.screen,
      { segment: "room", transition: "stack" },
      { segment: "desk", transition: "stack" },
    ]);
    await drawnWithin(100);
    await press(() => client.router.push("/list"));
    await elapse(150);
    expect(address()).toBe("/en/list");
    return frame;
  };

  test("is kept through a move the page sliding in makes by itself", async () => {
    const frame = await sliding(() => {});
    await press(() => client.router.push("/room"));
    await go(() => client.router.replace("/desk"));
    await drawnWithin(1500);
    expect([address(), frame.text()]).toEqual(["/en/room", "room"]);
    expect(frame.stack()).toEqual(["/en/home", "/en/list", "/en/room"]);
  });

  test("gives way to a later press", async () => {
    const frame = await sliding(() => {});
    await press(() => client.router.push("/room"));
    await press(() => client.router.push("/desk"));
    await drawnWithin(1500);
    expect([address(), frame.text()]).toEqual(["/en/desk", "desk"]);
  });
});

describe("a page a deep link lays under the one it opens", () => {
  const stackOf = (onFront: () => void, room: Partial<Screen> = {}, list: Partial<Screen> = {}) => {
    const under = pageOf("list", onFront, { transition: "stack", ...list });
    const frame = mountFrame(
      "/en/home",
      [
        { segment: "home" },
        under.screen,
        { segment: "room", transition: "stack", ...room },
        { segment: "thread", transition: "stack" },
        { segment: "desk", transition: "stack" },
      ],
      { stackOn: { room: "list", thread: "room" } },
    );
    return { under, frame };
  };
  const leave = () => void client.router.replace("/desk");

  for (const [held, wait] of [
    ["as soon as it is in front", 0],
    ["just before the page over it would be asked for", 430],
    ["just after", 470],
  ] as const)
    test(`does not leave by itself ${held}: the page pressed opens`, async () => {
      const { frame } = stackOf(() => void setTimeout(leave, wait));
      await drawnWithin(100);
      await go(() => client.router.enterDeepLink("/room"));
      await drawnWithin(3000);
      expect([address(), frame.text()]).toEqual(["/en/room", "room"]);
      expect(frame.stack()).toEqual(["/en/home", "/en/list", "/en/room"]);
    });

  test("is made only once the visitor goes back to it, and may leave then", async () => {
    const { under, frame } = stackOf(leave);
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    await drawnWithin(1500);
    expect(under.mounts.length).toBe(0);

    await press(() => client.router.back());
    await drawnWithin(1500);
    expect(under.activities).toContain("current");
    expect([address(), frame.text()]).toEqual(["/en/desk", "desk"]);
    expect(frame.stack()).toEqual(["/en/home", "/en/desk"]);
  });

  test("stays when it has no reason to leave, and is drawn by the back", async () => {
    const { frame } = stackOf(() => {});
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    await drawnWithin(1500);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([address(), frame.text()]).toEqual(["/en/list", "list 1"]);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([address(), frame.text()]).toEqual(["/en/home", "home"]);
  });

  test("two in a row are both laid, each made as the visitor reaches it", async () => {
    const { under, frame } = stackOf(() => {});
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/thread"));
    await drawnWithin(2500);
    expect([address(), under.mounts.length]).toEqual(["/en/thread", 0]);
    expect(frame.stack()).toEqual(["/en/home", "/en/list", "/en/room", "/en/thread"]);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([frame.text(), under.mounts.length]).toEqual(["room", 0]);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect(frame.text()).toBe("list 1");
  });

  test("a launch link lays them in place of the page the app started on", async () => {
    const { frame } = stackOf(leave);
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room", { resetStack: true }));
    await drawnWithin(3000);
    expect([address(), frame.text()]).toEqual(["/en/room", "room"]);
    expect(frame.stack()).toEqual(["/en/list", "/en/room"]);
  });

  test("a link arriving while another page slides in still opens its page over the one under it", async () => {
    const { frame } = stackOf(leave);
    await drawnWithin(100);
    await press(() => client.router.push("/thread"));
    await elapse(150);
    await go(() => client.router.enterDeepLink("/room"));
    await drawnWithin(3000);
    expect([address(), frame.text()]).toEqual(["/en/room", "room"]);
    expect(frame.stack()?.slice(-2)).toEqual(["/en/list", "/en/room"]);
  });

  test("a back or another link pressed right after the link is the newest wish", async () => {
    const { frame } = stackOf(leave, { drawsAfterMs: 300 });
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    await elapse(10);
    await press(() => client.router.push("/desk"));
    await drawnWithin(3000);
    expect([address(), frame.text()]).toEqual(["/en/desk", "desk"]);
    await go(() => client.router.enterDeepLink("/room"));
    await elapse(200);
    await press(() => client.router.back());
    await drawnWithin(3000);
    expect(address()).not.toBe("/en/room");
  });
});
