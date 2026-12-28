import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";

let { client, elapse, mountFrame } = {} as CsrFrame;
let CSR: typeof import("../ui/System/CSR").CSR;
const loadFrame = csrFrameOf((frame) => {
  ({ client, elapse, mountFrame } = frame);
});

/** `Element.animate` on the clock of the test, which happy-dom's does not follow. */
const animatedByTheClock: Element["animate"] = (_, options) => {
  const { promise, resolve } = Promise.withResolvers<Animation>();
  const timer = setTimeout(() => resolve(animation), typeof options === "number" ? options : Number(options?.duration));
  const animation = { finished: promise, cancel: () => clearTimeout(timer) } as unknown as Animation;
  return animation;
};
beforeAll(async () => {
  Element.prototype.animate = animatedByTheClock;
  await loadFrame();
  ({ CSR } = await import("../ui/System/CSR"));
});

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isAnswering = { isOn: true, refusesReads: false, endsWith: null as (() => unknown) | null };

let session = { ...isAnswering };
let asked: string[] = [];
beforeEach(() => {
  session = { ...isAnswering };
  asked = [];
  window.dispatchEvent(new Event("pointerdown"));
});

const guardOf = (name: string) => async () => {
  asked.push(`guard of ${name}`);
  await after(30);
  const { isOn, endsWith } = session;
  await after(50);
  if (endsWith) await endsWith();
  else if (!isOn) client.router.redirect("/signin");
};

const read = async (name: string, ms = 40) => {
  asked.push(name);
  await after(ms);
  if (!session.isOn || session.refusesReads) throw new Error(`${name} refused`);
};

const slide: Screen["config"] = { transition: "stack" };

/** A layout that keeps holds the pages behind the one in front as well. */
const onScreen = () => {
  const page = document.querySelector('[id^="pageContainer-"][data-page-type="current"]')?.cloneNode(true) as Element;
  for (const behind of page.querySelectorAll('[inert], [style*="display: none"]')) behind.remove();
  return page.querySelector('[role="alert"]') ? "failure" : (page.textContent ?? "");
};

const seenFor = async (ms: number) => {
  const seen: string[] = [];
  for (let at = 0; at < ms; at += 5) {
    await elapse(5);
    const now = onScreen();
    if (seen.at(-1) !== now) seen.push(now);
  }
  return seen;
};

const seenUntilFailed = async () => {
  const seen: string[] = [];
  while (seen.at(-1) !== "failure" && seen.length < 40) seen.push(...(await seenFor(5)));
  return [...new Set(seen)];
};

const press = async (move: () => void) => await act(async () => move());
const pressRetry = async () =>
  await press(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.click());

const openAt = async (href: string, screens: Screen[]) => {
  const { csrContext } = client;
  mountFrame(`/en/${href}`, screens, {
    draws: (values) => (
      <csrContext.Provider value={values}>
        <CSR.Wrapper appName="csrvaluestest" lang="en">
          {null}
        </CSR.Wrapper>
      </csrContext.Provider>
    ),
  });
  await seenFor(400);
  asked = [];
};

type GuardKind = "page" | "layout" | "layout that keeps";
const kinds: GuardKind[] = ["page", "layout", "layout that keeps"];
const guardsAsked = () => asked.filter((what) => what.startsWith("guard"));

describe.each(kinds)("a page behind the guard of a %s, opened as the one before it is refreshed", (kind) => {
  const openHall = async () => {
    const kept = { guard: guardOf("both") };
    const screenOf = (segment: string): Screen => ({
      segment,
      draw: async () => {
        await read(segment);
        return <main>{segment}</main>;
      },
      ...(kind === "layout that keeps" ? { kept } : { [kind === "page" ? "guard" : "layoutGuard"]: guardOf(segment) }),
    });
    await openAt("hall", [screenOf("hall"), screenOf("room"), { segment: "signin" }]);
    expect(onScreen()).toBe("hall");
  };
  const refreshOnTheWay = async () => {
    await press(() => client.router.push("/room"));
    await seenFor(100);
    expect(onScreen()).toBe("hall");
    await press(() => client.router.refresh());
  };
  const failBefore = async (change: Partial<typeof session>) => {
    await openHall();
    session.refusesReads = true;
    await refreshOnTheWay();
    asked = [];
    expect(await seenUntilFailed()).toEqual(["hall", "failure"]);
    Object.assign(session, change);
  };

  test("shows at once that it failed, and is left for where its guard sends the visitor", async () => {
    await failBefore({ isOn: false });
    expect(await seenFor(500)).toEqual(["failure", "signin"]);
  });

  test("stays as it is, button and all, if its guard lets the visitor in", async () => {
    await failBefore({});
    expect(await seenFor(500)).toEqual(["failure"]);
    session.refusesReads = false;
    await pressRetry();
    expect(await seenFor(200)).toEqual(["", "room"]);
    expect(guardsAsked().length).toBe(1);
  });

  test("stays as it is if its guard breaks", async () => {
    await failBefore({ endsWith: () => Promise.reject(new Error("the guard broke")) });
    expect(await seenFor(500)).toEqual(["failure"]);
    await pressRetry();
    expect((await seenFor(200)).at(-1)).toBe("failure");
    expect(guardsAsked().length).toBe(1);
  });

  test("stays as it is if its guard never answers, and can be tried again", async () => {
    await failBefore({ endsWith: () => new Promise(() => undefined) });
    expect(await seenFor(500)).toEqual(["failure"]);
    await elapse(65_000);
    expect(onScreen()).toBe("failure");
    session.refusesReads = false;
    await pressRetry();
    expect((await seenFor(200)).at(-1)).toBe("room");
  });

  test("is read once for a refresh, though a guard asked behind it refuses meanwhile", async () => {
    await failBefore({ isOn: false });
    await seenFor(35);
    Object.assign(session, isAnswering);
    await press(() => client.router.refresh());
    asked = [];
    expect((await seenFor(130)).at(-1)).toBe("room");
    expect(guardsAsked()).toEqual([]);
  });

  test("sends nobody on who has left it before its guard answers", async () => {
    await failBefore({ isOn: false });
    await seenFor(35);
    expect(onScreen()).toBe("failure");
    await press(() => void client.router.back());
    Object.assign(session, isAnswering);
    expect((await seenFor(500)).at(-1)).toBe("hall");
  });
});

test.each([
  ["guard", 100],
  ["layoutGuard", 100],
  ["guard", 75],
  ["layoutGuard", 75],
] as const)(
  "a session over by the refresh ends on the sign-in page, by a %s asked %d ms before it",
  async (by, before) => {
    const screenOf = (segment: string): Screen => ({
      segment,
      [by]: guardOf(segment),
      draw: async () => {
        await read(segment);
        return <main>{segment}</main>;
      },
    });
    await openAt("hall", [screenOf("hall"), screenOf("room"), { segment: "signin" }]);
    await press(() => client.router.push("/room"));
    await seenFor(before);
    session.isOn = false;
    await press(() => client.router.refresh());
    expect(await seenFor(500)).toEqual(["hall", "failure", "signin"]);
  },
);

describe("a guard asked behind a page that failed refuses once the visitor has left it", () => {
  const room = (more: Partial<Screen> = {}): Screen => ({
    segment: "room",
    guard: guardOf("room"),
    draw: async () => {
      await read("room");
      return <main>room</main>;
    },
    ...more,
  });
  const failRoom = async (screens: Screen[], refreshedAfter = 100) => {
    await openAt("hall", [...screens, { segment: "signin" }]);
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    await seenFor(refreshedAfter);
    session.isOn = false;
    await press(() => client.router.refresh());
    expect((await seenUntilFailed()).at(-1)).toBe("failure");
  };
  /** The guard has looked at the session, and refuses 45 ms after the visitor has gone on. */
  const goOnToAttic = async (attic: Partial<Screen>) => {
    await failRoom([{ segment: "hall" }, room(), { segment: "attic", ...attic }]);
    await seenFor(35);
    Object.assign(session, isAnswering);
    asked = [];
    await press(() => client.router.push("/attic"));
  };

  test("and the guard of the page they went on to is asked once", async () => {
    const draw = async () => {
      await read("attic", 20);
      return <main>attic</main>;
    };
    await goOnToAttic({ guard: guardOf("attic"), draw });
    expect((await seenFor(130)).at(-1)).toBe("attic");
    expect(asked).toEqual(["guard of attic", "attic"]);
  });

  test("and the page they went on to is read once, under a layout slower than it", async () => {
    const draw = async () => {
      await read("attic", 100);
      return <main>attic</main>;
    };
    await goOnToAttic({ layout: () => after(200), draw });
    expect((await seenFor(210)).at(-1)).toBe("attic");
    expect(asked).toEqual(["attic"]);
  });

  test("and it is asked no more as they slide back", async () => {
    const guard = async () => {
      asked.push("guard of room");
      const { isOn } = session;
      await after(10);
      if (!isOn) client.router.redirect("/signin");
    };
    await failRoom([{ segment: "hall", config: slide }, room({ config: slide, guard })], 25);
    asked = [];
    await press(() => void client.router.back());
    expect((await seenFor(600)).at(-1)).toBe("hall");
    expect(asked).toEqual([]);
  });
});

describe("a page that failed as the server was out of reach comes back by itself", () => {
  const unreachable = "base.error.serverUnreachable";
  const answers = {
    "never answers": () => new Promise<void>(() => undefined),
    "takes a request that failed for signed out": () => client.router.redirect("/signin"),
    "leads round to the page itself": () => client.router.redirect("/room"),
  };
  test.each(Object.entries(answers))("under a guard that %s", async (_, answer) => {
    let isDown = false;
    const guard = async () => {
      asked.push("guard of room");
      await after(20);
      if (isDown) await answer();
    };
    const draw = async () => {
      await after(20);
      if (isDown) throw Object.assign(new Error(unreachable), { error: unreachable });
      return <main>room</main>;
    };
    await openAt("hall", [{ segment: "hall" }, { segment: "room", guard, draw }, { segment: "signin" }]);
    await press(() => client.router.push("/room"));
    await seenFor(25);
    isDown = true;
    await press(() => client.router.refresh());
    expect((await seenUntilFailed()).at(-1)).toBe("failure");
    for (let seconds = 0; seconds < 180; seconds++) await elapse(1000);
    expect(onScreen()).toBe("failure");
    expect(guardsAsked().length).toBe(1);
    isDown = false;
    await press(() => window.dispatchEvent(new Event("online")));
    expect((await seenFor(100)).at(-1)).toBe("room");
  });
});

describe("the guard of a page that shows it failed is not asked", () => {
  const room: Screen = {
    segment: "room",
    guard: () => guardOf("room")(),
    draw: async () => {
      await read("room");
      return <main>room</main>;
    },
  };

  test("where nothing was refreshed", async () => {
    await openAt("hall", [{ segment: "hall" }, room]);
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    expect((await seenFor(500)).at(-1)).toBe("failure");
    expect(asked).toEqual(["guard of room", "room"]);
  });

  test("where the page before it was refreshed alone", async () => {
    await openAt("hall", [{ segment: "hall" }, room]);
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    await seenFor(100);
    await press(() => client.router.refresh({ scope: "page" }));
    expect((await seenFor(500)).at(-1)).toBe("failure");
    expect(asked).toEqual(["guard of room", "room"]);
  });

  test("where the refresh itself has asked it", async () => {
    session.refusesReads = true;
    await openAt("room", [room]);
    expect(onScreen()).toBe("failure");
    await press(() => client.router.refresh());
    expect((await seenFor(500)).at(-1)).toBe("failure");
    expect(asked).toEqual(["guard of room", "room"]);
  });
});

test.each([1, 3])("a guard that asks for a refresh the first %d times it runs comes to rest", async (times) => {
  const guard = async () => {
    asked.push("guard");
    await after(20);
    if (guardsAsked().length <= times) client.router.refresh();
    await after(5);
  };
  const draw = async () => {
    await read("room");
    return <main>room</main>;
  };
  await openAt("hall", [{ segment: "hall" }, { segment: "room", guard, draw }]);
  session.refusesReads = true;
  await press(() => client.router.push("/room"));
  expect((await seenFor(1000)).at(-1)).toBe("failure");
  expect(guardsAsked().length).toBe(times + 1);
  asked = [];
  expect(await seenFor(3000)).toEqual(["failure"]);
  expect(asked).toEqual([]);
});

describe("a page whose read has failed", () => {
  test("is read again as the visitor comes back to it from another that was refreshed", async () => {
    let reads = 0;
    const room: Screen = {
      segment: "room",
      config: slide,
      guard: () => guardOf("room")(),
      draw: async () => {
        reads += 1;
        session.refusesReads = reads === 1;
        await read("room", reads === 1 ? 1200 : 20);
        return <main>room</main>;
      },
    };
    await openAt("hall", [{ segment: "hall", config: slide }, room, { segment: "attic", config: slide }]);
    await press(() => client.router.push("/room"));
    await seenFor(500);
    await press(() => client.router.push("/attic"));
    await seenFor(500);
    await press(() => client.router.refresh());
    await seenFor(1000);
    session.refusesReads = false;
    await press(() => void client.router.back());
    const seen = await seenFor(1500);
    expect(seen.at(-1)).toBe("room");
    expect(seen).not.toContain("failure");
  });

  test("asks its guard anew at each refresh, however many come before it has answered", async () => {
    const room: Screen = {
      segment: "room",
      config: { previousPageStays: 50 },
      guard: () => guardOf("room")(),
      draw: async () => {
        await read("room", 20);
        return <main>room</main>;
      },
    };
    await openAt("hall", [{ segment: "hall" }, room, { segment: "signin" }]);
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    await seenFor(5);
    await press(() => client.router.refresh());
    await seenFor(130);
    await press(() => client.router.refresh());
    await seenFor(45);
    session.isOn = false;
    await press(() => client.router.refresh());
    expect((await seenFor(800)).at(-1)).toBe("signin");
  });
});

describe("a page the visitor has come back to, long after another was refreshed over it", () => {
  const openListAgain = async () => {
    const list: Screen = {
      segment: "list",
      search: "q",
      config: slide,
      layoutGuard: () => guardOf("list")(),
      draw: (async ({ q = "" }: { q?: string }) => {
        await read("list", 20);
        return <main>{`list${q}`}</main>;
      }) as never,
    };
    await openAt("list", [list, { segment: "record", config: slide }]);
    await press(() => client.router.push("/record"));
    await seenFor(600);
    await press(() => client.router.refresh());
    await seenFor(600);
    await press(() => void client.router.back());
    await seenFor(1000);
    await elapse(30_000);
    expect(onScreen()).toBe("list");
    session.refusesReads = true;
    asked = [];
  };

  test("stays as it was drawn as it alone is refreshed and the server is down", async () => {
    await openListAgain();
    session.endsWith = () => Promise.reject(new Error("the guard broke"));
    await press(() => client.router.refresh({ scope: "page" }));
    expect(await seenFor(500)).toEqual(["list"]);
    expect(guardsAsked()).toEqual([]);
  });

  test("shows at once that its next query failed, whatever its guard does", async () => {
    await openListAgain();
    session.endsWith = () => new Promise(() => undefined);
    await press(() => client.router.replace("/list?q=2"));
    expect(await seenFor(50)).toEqual(["list", "failure"]);
    await elapse(65_000);
    expect(onScreen()).toBe("failure");
  });
});

test("the guard of an address the visitor has left is not asked again as its read fails", async () => {
  const codes: string[] = [];
  const hall: Screen = {
    segment: "hall",
    search: "code",
    guard: (async ({ code = "" }: { code?: string }) => {
      if (code && codes.includes(code)) client.router.redirect("/signin");
      codes.push(code);
    }) as never,
    draw: (async ({ code }: { code?: string }) => {
      await after(code ? 60 : 20);
      if (code) throw new Error("the code is spent");
      return <main>hall</main>;
    }) as never,
  };
  await openAt("hall", [hall, { segment: "signin" }]);
  await press(() => client.router.replace("/hall?code=once"));
  await elapse(30);
  await press(() => client.router.replace("/hall"));
  expect(await seenFor(300)).toEqual(["hall"]);
  expect(codes).toEqual(["", "once", ""]);
});
