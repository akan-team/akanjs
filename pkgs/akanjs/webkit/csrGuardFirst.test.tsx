import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";

let { client, elapse, mountFrame } = {} as CsrFrame;
let CSR: typeof import("../ui/System/CSR").CSR;
const loadFrame = csrFrameOf((frame) => {
  ({ client, elapse, mountFrame } = frame);
});
beforeAll(async () => {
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

/** Two questions, one after the other, and the sign-in page for whom the second finds signed out. */
const guardOf = (name: string) => async () => {
  asked.push(`guard of ${name}`);
  await after(30);
  const { isOn, endsWith } = session;
  await after(50);
  if (endsWith) await endsWith();
  else if (!isOn) client.router.redirect("/signin");
};

const read = async (name: string) => {
  asked.push(name);
  const isRefused = !session.isOn || session.refusesReads;
  await after(20);
  if (isRefused) throw new Error(`${name} refused`);
};

type GuardKind = "page" | "layout" | "layout that keeps";
const kinds: GuardKind[] = ["page", "layout", "layout that keeps"];

const screensOf = (kind: GuardKind, config: Screen["config"] = { previousPageStays: "untilDrawn" }): Screen[] => {
  const kept = { guard: guardOf("both") };
  const guardedAs = (segment: string): Partial<Screen> => {
    if (kind === "layout that keeps") return { kept };
    return { [kind === "page" ? "guard" : "layoutGuard"]: guardOf(segment) };
  };
  return [
    ...["hall", "room"].map((segment) => ({
      ...{ segment, config, ...guardedAs(segment) },
      draw: async () => {
        await read(segment);
        return <main>{segment}</main>;
      },
    })),
    { segment: "signin" },
  ];
};

/** The same behind a hall anyone may see, whose refresh sends nobody off. */
const underOpenHall = (kind: GuardKind, config?: Screen["config"]): Screen[] => [
  { segment: "hall" },
  ...screensOf(kind, config).slice(1),
];

/** A layout that keeps holds the pages behind the one in front as well. */
const onScreen = () => {
  const page = document.querySelector('[id^="pageContainer-"][data-page-type="current"]')?.cloneNode(true) as Element;
  for (const behind of page.querySelectorAll('[inert], [style*="display: none"]')) behind.remove();
  return page.querySelector('[role="alert"]') ? "failure" : page.textContent;
};

/** What the visitor sees for `ms`, one entry for each change. */
const seenFor = async (ms: number) => {
  const seen: string[] = [];
  for (let at = 0; at < ms; at += 5) {
    await elapse(5);
    const now = onScreen();
    if (seen.at(-1) !== now) seen.push(now);
  }
  return seen;
};

const press = async (move: () => void) => await act(async () => move());

const openAt = (segment: string, screens: Screen[]) => {
  const { csrContext } = client;
  mountFrame(`/en/${segment}`, screens, {
    draws: (values) => (
      <csrContext.Provider value={values}>
        <CSR.Wrapper appName="csrvaluestest" lang="en">
          {null}
        </CSR.Wrapper>
      </csrContext.Provider>
    ),
  });
};

const openHall = async (screens: Screen[]) => {
  openAt("hall", screens);
  await seenFor(200);
  expect(onScreen()).toBe("hall");
  asked = [];
};

const justBeforeItReads = 75;

/** The hall, still on screen, is refreshed as the room's guards, asked before, are about to let the visitor in. */
const refreshOnTheWay = async () => {
  await press(() => client.router.push("/room"));
  await elapse(justBeforeItReads);
  await press(() => client.router.refresh());
};
const retry = () => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.click();
const pressRetry = async () => await press(retry);

describe.each(kinds)("the guard of a %s", (kind) => {
  test("sends a visitor on their way to a page off before they see it fail", async () => {
    await openHall(screensOf(kind));
    setTimeout(() => (session.isOn = false), justBeforeItReads);
    await refreshOnTheWay();
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
  });

  test("sends them off as well when it has failed already, out of their sight", async () => {
    await openHall(screensOf(kind));
    setTimeout(() => (session.isOn = false), justBeforeItReads);
    await press(() => client.router.push("/room"));
    await elapse(100);
    await press(() => client.router.refresh());
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
  });

  test("lets them in, and they see it fail then", async () => {
    await openHall(screensOf(kind));
    session.refusesReads = true;
    await refreshOnTheWay();
    expect(await seenFor(100)).toEqual(["hall"]);
    expect(await seenFor(100)).toEqual(["hall", "failure"]);
    session.refusesReads = false;
    asked = [];
    await pressRetry();
    expect((await seenFor(100)).at(-1)).toBe("room");
    expect(asked).toEqual(["room"]);
  });

  test("breaks itself, which they see as they would on a first opening", async () => {
    await openHall(screensOf(kind));
    session.refusesReads = true;
    setTimeout(() => (session.endsWith = () => Promise.reject(new Error("the guard broke"))), justBeforeItReads);
    await refreshOnTheWay();
    expect(await seenFor(70)).toEqual(["hall"]);
    expect((await seenFor(130)).at(-1)).toBe("failure");
  });

  test("never answers, and they are told so as on a first opening", async () => {
    await openHall(screensOf(kind, { previousPageStays: 150 }));
    session.refusesReads = true;
    setTimeout(() => (session.endsWith = () => new Promise(() => undefined)), justBeforeItReads);
    await refreshOnTheWay();
    expect(await seenFor(1000)).toEqual(["hall", ""]);
    await elapse(60_000);
    expect(onScreen()).toBe("failure");
    session = { ...isAnswering };
    await pressRetry();
    expect((await seenFor(200)).at(-1)).toBe("room");
  });

  test("is not asked again about a page that does not fail, nor holds it up", async () => {
    await openHall(screensOf(kind));
    await refreshOnTheWay();
    expect(await seenFor(20)).toEqual(["hall"]);
    expect((await seenFor(40)).at(-1)).toBe("room");
    await elapse(500);
    const [ofRoom, ofHall] = kind === "layout that keeps" ? ["both", "both"] : ["room", "hall"];
    expect(asked.slice(0, 3)).toEqual([`guard of ${ofRoom}`, `guard of ${ofHall}`, "room"]);
    expect(asked.filter((what) => what.startsWith("guard")).length).toBe(2);
  });

  test("keeps the page a refresh is asked on until it has answered", async () => {
    await openHall(screensOf(kind));
    session.isOn = false;
    await press(() => client.router.refresh());
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
    expect(asked.includes("hall")).toBe(false);
  });

  test("is waited for again as a second refresh comes before its answer", async () => {
    await openHall(screensOf(kind));
    setTimeout(() => (session.isOn = false), justBeforeItReads);
    await refreshOnTheWay();
    await elapse(40);
    await press(() => client.router.refresh());
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
  });

  test("is asked once more as the session ends after it looked and a second refresh follows", async () => {
    await openHall(underOpenHall(kind));
    session.refusesReads = true;
    await refreshOnTheWay();
    await seenFor(65);
    session.isOn = false;
    await press(() => client.router.refresh());
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
  });

  test("is asked once more as well when that refresh is of the page itself, on screen by now", async () => {
    await openHall(underOpenHall(kind, { previousPageStays: 50 }));
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    await elapse(40);
    await press(() => client.router.refresh());
    await seenFor(100);
    expect(onScreen()).toBe("");
    session.isOn = false;
    await press(() => client.router.refresh());
    expect(await seenFor(500)).toEqual(["", "signin"]);
  });

  test("is heard on the page the visitor went back to meanwhile", async () => {
    await openHall(screensOf(kind));
    setTimeout(() => (session.isOn = false), justBeforeItReads);
    await refreshOnTheWay();
    await elapse(40);
    await press(() => client.router.back());
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
  });
});

describe.each(kinds)("the first page opened, under the guard of a %s", (kind) => {
  /** The guard lets the visitor in, and the session ends while the page still waits for its two reads. */
  const openAsTheSessionEnds = async () => {
    const waits = [200, 240];
    const draw = async () => {
      asked.push("room");
      const reads = waits.map(async (ms) => {
        await after(ms);
        if (!session.isOn) throw new Error("room refused");
      });
      await Promise.all(reads);
      return <main>room</main>;
    };
    const [, guarded, signin] = screensOf(kind);
    openAt("room", [{ ...guarded, draw, loading: () => <i>loading</i> }, signin] as Screen[]);
    expect(await seenFor(150)).toEqual(["loading"]);
    asked = [];
    waits.splice(0, 2, 20, 40);
    session.isOn = false;
    expect(await seenFor(140)).toEqual(["loading", "failure"]);
  };
  const refresh = () => client.router.refresh();

  test("fails before them once, not again as the refresh asks the guard", async () => {
    await openAsTheSessionEnds();
    await press(refresh);
    expect(await seenFor(500)).toEqual(["loading", "signin"]);
    expect(asked.includes("room")).toBe(false);
  });

  test("nor as the refresh comes twice", async () => {
    await openAsTheSessionEnds();
    await press(refresh);
    expect(await seenFor(50)).toEqual(["loading"]);
    await press(refresh);
    expect(await seenFor(500)).toEqual(["loading", "signin"]);
  });

  test.each([
    ["before", [retry, refresh]],
    ["after", [refresh, retry]],
  ] as const)("nor as they press the button in the same moment, %s the refresh", async (_, moves) => {
    await openAsTheSessionEnds();
    await press(() => {
      for (const move of moves) move();
    });
    expect(await seenFor(500)).toEqual(["loading", "signin"]);
  });

  test("fails again at once as the page alone is refreshed, which asks no guard", async () => {
    await openAsTheSessionEnds();
    await press(() => client.router.refresh({ scope: "page" }));
    expect(await seenFor(500)).toEqual(["loading", "failure"]);
    expect(asked).toEqual(["room"]);
  });

  test("is never seen to fail where the guard sends them off at once", async () => {
    session.isOn = false;
    openAt("room", screensOf(kind));
    expect((await seenFor(500)).filter(Boolean)).toEqual(["signin"]);
    expect(asked.includes("room")).toBe(false);
  });
});

describe("a layout that keeps, whose own read is refused", () => {
  const keptScreens = (): Screen[] => {
    const kept = { guard: guardOf("both"), load: () => read("layout") };
    const config: Screen["config"] = { previousPageStays: "untilDrawn" };
    return [{ segment: "hall" }, { segment: "room", kept, config }, { segment: "attic", kept, config }];
  };

  test("is not seen to fail before the guard sends a visitor on their way to it off", async () => {
    await openHall([...keptScreens(), { segment: "signin" }]);
    setTimeout(() => (session.isOn = false), justBeforeItReads);
    await refreshOnTheWay();
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
  });

  test("is not seen to fail before the guard has answered for the next page under it", async () => {
    await openHall([...keptScreens(), { segment: "signin" }]);
    await press(() => client.router.push("/room"));
    await seenFor(500);
    expect(onScreen()).toBe("room");
    await press(() => client.router.refresh());
    await elapse(75);
    session.isOn = false;
    await press(() => client.router.push("/attic"));
    expect(await seenFor(500)).toEqual(["room", "signin"]);
  });
});

describe("a page the visitor has seen, long after another was refreshed over it", () => {
  const openListAgain = async () => {
    const list: Screen = {
      segment: "hall",
      search: "q",
      layoutGuard: guardOf("hall"),
      draw: (async ({ q = "" }: { q?: string }) => {
        await read("hall");
        return <main>{`hall${q}`}</main>;
      }) as never,
    };
    await openHall([list, { segment: "room", guard: guardOf("room") }]);
    await press(() => client.router.push("/room"));
    await seenFor(300);
    await press(() => client.router.refresh());
    await seenFor(300);
    await press(() => client.router.back());
    await elapse(30_000);
    expect(onScreen()).toBe("hall");
    session.refusesReads = true;
    asked = [];
  };

  test("stays as it was drawn as it alone is refreshed and the server is down", async () => {
    await openListAgain();
    session.endsWith = () => Promise.reject(new Error("the guard broke"));
    await press(() => client.router.refresh({ scope: "page" }));
    expect(await seenFor(500)).toEqual(["hall"]);
    expect(asked).toEqual(["hall"]);
  });

  test("shows at once that its next query failed, and again as it is retried, whatever its guard does", async () => {
    await openListAgain();
    session.endsWith = () => new Promise(() => undefined);
    await press(() => client.router.replace("/hall?q=2"));
    expect(await seenFor(50)).toEqual(["hall", "failure"]);
    await pressRetry();
    expect((await seenFor(50)).at(-1)).toBe("failure");
    expect(asked).toEqual(["hall", "hall"]);
  });
});

describe("a guard is asked only so often", () => {
  test("not at all for a read of an address the visitor has left", async () => {
    const seen: string[] = [];
    const hall: Screen = {
      segment: "hall",
      search: "code",
      guard: (async ({ code = "" }: { code?: string }) => {
        if (code && seen.includes(code)) client.router.redirect("/signin");
        seen.push(code);
      }) as never,
      draw: (async ({ code }: { code?: string }) => {
        await after(code ? 60 : 20);
        if (code) throw new Error("the code is spent");
        return <main>hall</main>;
      }) as never,
    };
    await openHall([hall, { segment: "signin" }]);
    await press(() => client.router.replace("/hall?code=once"));
    await elapse(30);
    await press(() => client.router.replace("/hall"));
    expect(await seenFor(300)).toEqual(["hall"]);
    expect(seen).toEqual(["", "once", ""]);
  });

  test("where it asks for a refresh itself each time it runs", async () => {
    const guard = async () => {
      asked.push("guard");
      await after(20);
      client.router.refresh();
      await after(5);
    };
    await openHall([{ segment: "hall" }, { segment: "room", guard, draw: () => read("room") as never }]);
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    expect((await seenFor(3000)).at(-1)).toBe("failure");
    expect(asked).toEqual(["guard", "room", "guard", "guard"]);
  });

  test("where a read that fails asks for a refresh each time", async () => {
    const draw = async () => {
      setTimeout(() => client.router.refresh(), 25);
      return (await read("room")) as never;
    };
    await openHall([{ segment: "hall" }, { segment: "room", guard: guardOf("room"), draw }]);
    session.refusesReads = true;
    await press(() => client.router.push("/room"));
    await seenFor(3000);
    expect(asked.length).toBeLessThan(6);
  });
});
