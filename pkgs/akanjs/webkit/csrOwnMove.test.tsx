import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act, type ReactNode, useEffect, useState } from "react";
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

  const leaving = async () => {
    const home = pageOf("home", () => {});
    const frame = mountFrame("/en/home?tab=1", [home.screen, { segment: "room", drawsAfterMs: 300 }]);
    await drawnWithin(100);
    await press(() => client.router.push("/room"));
    await elapse(50);
    return { home, frame };
  };

  for (const href of ["/home?tab=1", "/home?tab=2"])
    test(`takes its place when the visitor pressed it later: ${href}`, async () => {
      const { home, frame } = await leaving();
      await press(() => client.router.replace(href, { shallow: true, scrollToTop: false }));
      await drawnWithin(800);
      expect([address(), frame.text(), home.mounts.length]).toEqual([`/en${href}`, "home 1", 1]);
      expect(frame.stack()).toEqual(["/en/home"]);
    });

  test("does not take its place in the press that asked for that page", async () => {
    const home = pageOf("home", () => {});
    const frame = mountFrame("/en/home?tab=1", [home.screen, { segment: "room", drawsAfterMs: 300 }]);
    await drawnWithin(100);
    await press(() => {
      void client.router.push("/room");
      void client.router.replace("/home", { shallow: true, scrollToTop: false });
    });
    await drawnWithin(800);
    expect([address(), frame.text(), home.mounts.length]).toEqual(["/en/room", "room", 1]);
    expect(frame.stack()).toEqual(["/en/home", "/en/room"]);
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

  test("gives way to a later press that stays on the page sliding in", async () => {
    const frame = await sliding(() => {});
    await press(() => client.router.push("/room"));
    await press(() => client.router.replace("/list?tab=2", { shallow: true }));
    await drawnWithin(1500);
    expect([address(), frame.text()]).toEqual(["/en/list?tab=2", "list 1"]);
    expect(frame.stack()).toEqual(["/en/home", "/en/list"]);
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

describe("the page on screen, leaving by itself as a link opens another", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const wrap = (page: ReactNode) => <section>{page}</section>;
  const framed = (home: Partial<Screen>, room: Partial<Screen>, desk: Partial<Screen> = {}) =>
    mountFrame("/en/home", [
      { segment: "home", ...home },
      { segment: "room", ...room },
      { segment: "desk", ...desk },
      { segment: "signin" },
    ]);
  const leave = () => client.router.replace("/desk");
  const link = (resetStack = false) => client.router.enterDeepLink("/room", { resetStack });

  for (const after of [0, 40, 200, 380]) {
    test(`${after} ms after the link does so once the visitor is back on it`, async () => {
      const frame = framed({}, { drawsAfterMs: 400 });
      await drawnWithin(100);
      await go(() => link());
      await elapse(after);
      await go(leave);
      await drawnWithin(2000);
      expect([address(), frame.text(), frame.stack()]).toEqual(["/en/room", "room", ["/en/home", "/en/room"]]);
      await press(() => client.router.back());
      await drawnWithin(1500);
      expect([address(), frame.text(), frame.stack()]).toEqual(["/en/desk", "desk", ["/en/desk"]]);
    });

    test(`${after} ms after a launch link does not take the link's place`, async () => {
      const frame = framed({}, { drawsAfterMs: 400 });
      await drawnWithin(100);
      await go(() => link(true));
      await elapse(after);
      await go(leave);
      await drawnWithin(2000);
      expect([address(), frame.text(), frame.stack()]).toEqual(["/en/room", "room", ["/en", "/en/room"]]);
    });
  }

  const Leaving = () => {
    useEffect(() => void leave(), []);
    return <main>home</main>;
  };
  const drawnLate: [string, Partial<Screen>][] = [
    [
      "its data came",
      {
        draw: async () => {
          await wait(200);
          return <Leaving />;
        },
      },
    ],
    ["its guard let it in", { guard: () => wait(200) as Promise<void>, draw: () => <Leaving /> }],
  ];
  const linked: [string, Partial<Screen>][] = [
    ["is switched in", { drawsAfterMs: 400 }],
    ["is switched in under a layout", { drawsAfterMs: 400, wrap }],
    ["slides in under a layout", { drawsAfterMs: 400, transition: "stack", wrap }],
    ["slides in at once", { transition: "stack" }],
    ["is one its route keeps", { drawsAfterMs: 400, cache: true }],
  ];
  for (const [why, home] of drawnLate)
    for (const [how, room] of linked)
      test(`as it is first drawn, once ${why}, waits until the visitor is back: the link's page ${how}`, async () => {
        const launched = framed(home, room);
        await drawnWithin(100);
        await go(() => link(true));
        await drawnWithin(2500);
        expect([address(), launched.text(), launched.stack()]).toEqual(["/en/room", "room", ["/en", "/en/room"]]);
        const frame = framed(home, room);
        await drawnWithin(100);
        await go(() => link());
        await drawnWithin(2500);
        expect([address(), frame.text(), frame.stack()]).toEqual(["/en/room", "room", ["/en/home", "/en/room"]]);
        await press(() => client.router.back());
        await drawnWithin(1500);
        expect([address(), frame.text(), frame.stack()]).toEqual(["/en/desk", "desk", ["/en/desk"]]);
      });

  for (const move of ["redirect", "replace"] as const)
    test(`by a ${move} of a guard that answers late does so once the visitor is back on it`, async () => {
      const guard = async () => {
        await wait(200);
        client.router[move]("/desk");
      };
      for (const room of [{ drawsAfterMs: 400 }, { drawsAfterMs: 400, transition: "stack" as const }]) {
        const frame = framed({ guard }, room);
        await drawnWithin(100);
        await go(() => link());
        await drawnWithin(2500);
        expect([address(), frame.text(), frame.stack()]).toEqual(["/en/room", "room", ["/en/home", "/en/room"]]);
        await press(() => client.router.back());
        await drawnWithin(1500);
        expect([address(), frame.text(), frame.stack()]).toEqual(["/en/desk", "desk", ["/en/desk"]]);
      }
    });

  test("is drawn at once when the link is given up before its page came", async () => {
    const draw = async () => {
      await wait(200);
      return <main>home</main>;
    };
    const frame = framed({ draw }, { drawsAfterMs: 1000 });
    await drawnWithin(100);
    await go(() => link());
    await drawnWithin(300);
    expect(frame.text()).toBe("");
    await press(() => client.router.back());
    await drawnWithin(50);
    expect([address(), frame.text()]).toEqual(["/en/home", "home"]);
  });

  test("keeps the link's page marked as on its way, also one its route keeps", async () => {
    for (const cache of [false, true]) {
      framed({}, { drawsAfterMs: 600, transition: "stack", cache });
      await drawnWithin(100);
      await go(() => {
        link();
        leave();
      });
      expect(globalThis.__AKAN_PENDING_NAVIGATION__?.entry?.href).toEndWith("/en/room");
      await drawnWithin(1500);
      expect(address()).toBe("/en/room");
    }
  });

  test("is drawn at once when the visitor presses their way to it again", async () => {
    const draw = async () => {
      await wait(200);
      return <main>home</main>;
    };
    const frame = framed({ draw, cache: true }, {});
    await drawnWithin(100);
    await go(() => link());
    await drawnWithin(1000);
    await press(() => client.router.push("/desk"));
    await drawnWithin(500);
    const { history } = frame.seen.latest ?? {};
    //? What a warning of low memory does to a page out of sight, which is drawn from its start again.
    if (history) history.current.dormant = new Set([`${history.current.locations[0]?.entryId}`]);
    await press(() => client.router.push("/home"));
    await drawnWithin(500);
    expect([address(), frame.text()]).toEqual(["/en/home", "home"]);
  });

  test("does not take the place of the page the link's own page sent the visitor on to", async () => {
    const guard = () => client.router.redirect("/signin");
    const frame = mountFrame("/en/home", [
      { segment: "home" },
      { segment: "room", guard },
      { segment: "desk" },
      { segment: "signin", drawsAfterMs: 400 },
    ]);
    await drawnWithin(100);
    await go(() => link());
    await drawnWithin(200);
    await go(leave);
    await drawnWithin(1000);
    expect([address(), frame.text(), frame.stack()]).toEqual(["/en/signin", "signin", ["/en/home", "/en/signin"]]);
  });

  test("a link to the page itself, at another query, is drawn as any move to it", async () => {
    const draw = async () => {
      await wait(200);
      return <main>home</main>;
    };
    const frame = framed({ draw, search: "from" }, {});
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/home?from=push"));
    await drawnWithin(500);
    expect([address(), frame.text()]).toEqual(["/en/home?from=push", "home"]);
  });

  test("in the same moment as the link, before it or after, keeps the link's page", async () => {
    for (const moves of [
      [leave, link],
      [link, leave],
    ]) {
      const frame = framed({}, { drawsAfterMs: 300 }, { drawsAfterMs: 100 });
      await drawnWithin(100);
      await go(() => {
        for (const move of moves) move();
      });
      await drawnWithin(1500);
      expect([address(), frame.text()]).toEqual(["/en/room", "room"]);
    }
  });

  test("leaves as soon as the visitor gives the link up", async () => {
    const frame = framed({}, { drawsAfterMs: 800 });
    await drawnWithin(100);
    await go(() => link());
    await go(leave);
    await elapse(50);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([address(), frame.text(), frame.stack()]).toEqual(["/en/desk", "desk", ["/en/desk"]]);
  });

  test("a press made meanwhile still wins over the link, also one that replaces the page", async () => {
    const pressed: ["push" | "replace", string[]][] = [
      ["push", ["/en/home", "/en/signin"]],
      ["replace", ["/en/home", "/en/signin"]],
    ];
    for (const [kind, stack] of pressed) {
      const frame = framed({}, { drawsAfterMs: 800 });
      await drawnWithin(100);
      await go(() => link());
      if (kind === "push") await go(leave);
      await elapse(50);
      await press(() => client.router[kind]("/signin"));
      await drawnWithin(1500);
      expect([address(), frame.text(), frame.stack()]).toEqual(["/en/signin", "signin", stack]);
    }
  });

  test("a move made after the link's page came is of that page", async () => {
    const frame = framed({}, { drawsAfterMs: 200 });
    await drawnWithin(100);
    await go(() => link());
    await go(leave);
    await drawnWithin(600);
    await go(() => client.router.replace("/signin"));
    await drawnWithin(600);
    expect([address(), frame.text(), frame.stack()]).toEqual(["/en/signin", "signin", ["/en/home", "/en/signin"]]);
  });
});

describe("the page a link opens still sends the visitor on", () => {
  const opened = async (room: Partial<Screen>, meanwhile: () => void = () => {}) => {
    const frame = mountFrame("/en/home", [
      { segment: "home" },
      { segment: "room", ...room },
      { segment: "desk" },
      { segment: "signin" },
    ]);
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    await go(meanwhile);
    await drawnWithin(3000);
    const sentTo = [address(), frame.text(), frame.stack()];
    await press(() => client.router.back());
    await drawnWithin(1500);
    return [...sentTo, address(), frame.text()];
  };
  const signedOut = ["/en/signin", "signin", ["/en/home", "/en/signin"], "/en/home", "home"];
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const signIn = () => void client.router.replace("/signin");
  const Leaving = ({ after }: { after: number }) => {
    useEffect(() => void setTimeout(signIn, after), []);
    return <main>room</main>;
  };

  for (const transition of ["none", "stack"] as const) {
    test(`by a redirect of its guard, at once or after a wait (${transition})`, async () => {
      expect(await opened({ guard: () => client.router.redirect("/signin"), transition })).toEqual(signedOut);
      const later = async () => {
        await wait(200);
        client.router.redirect("/signin");
      };
      expect(await opened({ guard: later, transition })).toEqual(signedOut);
    });

    test(`by a replace of its guard, also one that goes on after it (${transition})`, async () => {
      const ends = async () => {
        await wait(200);
        signIn();
      };
      expect(await opened({ guard: ends, transition })).toEqual(signedOut);
      const goesOn = async () => {
        await wait(200);
        signIn();
        await wait(100);
      };
      expect(await opened({ guard: goesOn, transition })).toEqual(signedOut);
    });

    test(`by a replace of its render, which goes on and draws (${transition})`, async () => {
      const draw = async () => {
        await wait(30);
        signIn();
        await wait(100);
        return <main>room</main>;
      };
      expect(await opened({ draw, transition })).toEqual(signedOut);
    });

    test(`by an effect of its own, as it shows or later (${transition})`, async () => {
      for (const after of [0, 100, 600])
        expect(await opened({ draw: () => <Leaving after={after} />, transition })).toEqual(signedOut);
    });

    test(`by an effect of its layout while the page is still read (${transition})`, async () => {
      for (const after of [0, 100]) {
        const wrap = (page: ReactNode) => (
          <section>
            <Leaving after={after} />
            {page}
          </section>
        );
        expect(await opened({ drawsAfterMs: 600, wrap, transition })).toEqual(signedOut);
      }
    });
  }

  test("by a gate above the pages, which acts as the page comes", async () => {
    const frame = mountFrame("/en/home", [
      { segment: "home" },
      { segment: "room", drawsAfterMs: 600, transition: "stack" },
      { segment: "signin" },
    ]);
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    for (let turn = 0; turn < 50 && address() !== "/en/room"; turn++) await elapse(10);
    await go(signIn);
    await drawnWithin(2500);
    expect([address(), frame.text()]).toEqual(["/en/signin", "signin"]);
  });

  test("asked once by a guard that says so at once, and by a redirect however late", async () => {
    let asked = 0;
    const atOnce = () => {
      asked += 1;
      signIn();
    };
    const late = async () => {
      asked += 1;
      await wait(200);
      client.router.redirect("/signin");
    };
    expect([await opened({ guard: atOnce }), await opened({ guard: late }), asked]).toEqual([signedOut, signedOut, 2]);
  });

  test("beside a guard of the page on screen that answers in the same moment, or sent the visitor on before", async () => {
    const sentOn = async (home: Partial<Screen>, room: Partial<Screen>) => {
      const frame = mountFrame("/en/home", [
        { segment: "home", ...home },
        { segment: "room", ...room },
        { segment: "desk" },
        { segment: "signin" },
      ]);
      await drawnWithin(100);
      await go(() => client.router.enterDeepLink("/room"));
      await drawnWithin(3000);
      return [address(), frame.text()];
    };
    const answer = wait(300);
    const asks = async () => {
      await answer;
      signIn();
    };
    expect(await sentOn({ guard: () => answer as Promise<void> }, { guard: asks })).toEqual(["/en/signin", "signin"]);
    const leaves = async () => {
      await wait(200);
      client.router.replace("/desk");
    };
    expect(await sentOn({ guard: leaves }, { draw: () => <Leaving after={600} /> })).toEqual(["/en/signin", "signin"]);
  });

  test("and one a press opens is asked once, wherever it sends the visitor", async () => {
    let asked = 0;
    const passesOn = async () => {
      asked += 1;
      await wait(200);
      client.router.replace("/desk");
      await wait(100);
    };
    const frame = mountFrame("/en/home", [
      { segment: "home" },
      { segment: "room", guard: () => client.router.redirect("/signin") },
      { segment: "desk" },
      { segment: "signin", guard: passesOn },
    ]);
    await drawnWithin(100);
    await press(() => client.router.push("/room"));
    await drawnWithin(1500);
    expect([address(), frame.text(), asked]).toEqual(["/en/desk", "desk", 1]);
  });

  test("by its render or by an effect, where its route keeps the page", async () => {
    const draw = async () => {
      await wait(30);
      signIn();
      await wait(100);
      return <main>room</main>;
    };
    expect(await opened({ draw, cache: true })).toEqual(signedOut);
    const wrap = (page: ReactNode) => (
      <section>
        <Leaving after={0} />
        {page}
      </section>
    );
    expect(await opened({ drawsAfterMs: 600, wrap, cache: true })).toEqual(signedOut);
  });

  test("a link to a page its route holds shows it as the visitor left it", async () => {
    const mounts: number[] = [];
    const Room = () => {
      useEffect(() => void mounts.push(1), []);
      return <main>room</main>;
    };
    const screens = [{ segment: "home" }, { segment: "room", draw: () => <Room />, cache: true }, { segment: "desk" }];
    const frame = mountFrame("/en/home", screens);
    await drawnWithin(100);
    await go(() => client.router.enterDeepLink("/room"));
    await drawnWithin(500);
    await press(() => client.router.push("/desk"));
    await drawnWithin(500);
    await go(() => client.router.enterDeepLink("/room"));
    await drawnWithin(500);
    expect([address(), frame.text(), mounts.length]).toEqual(["/en/room", "room", 1]);
  });

  test("though the page on screen asked to leave as well", async () => {
    const later = async () => {
      await wait(200);
      client.router.redirect("/signin");
    };
    const leave = () => client.router.replace("/desk");
    expect(await opened({ guard: later }, leave)).toEqual([...signedOut.slice(0, 3), "/en/desk", "desk"]);
  });
});

describe("the app's push, and then its replace to the page on screen", () => {
  for (const [when, ms] of Object.entries({ "slides in": 150, "is at rest": 1000 }))
    test(`gives the push up while that page ${when}`, async () => {
      const frame = mountFrame("/en/home", [
        { segment: "home" },
        { segment: "room", transition: "stack" },
        { segment: "desk", transition: "stack", drawsAfterMs: 200 },
      ]);
      await drawnWithin(100);
      await press(() => client.router.push("/room"));
      await drawnWithin(ms);
      await go(() => client.router.push("/desk"));
      await drawnWithin(20);
      await go(() => client.router.replace("/room"));
      await drawnWithin(1500);
      expect([address(), frame.text()]).toEqual(["/en/room", "room"]);
    });
});
