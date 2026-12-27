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

const openHall = async (screens: Screen[]) => {
  const { csrContext } = client;
  mountFrame("/en/hall", screens, {
    draws: (values) => (
      <csrContext.Provider value={values}>
        <CSR.Wrapper appName="csrvaluestest" lang="en">
          {null}
        </CSR.Wrapper>
      </csrContext.Provider>
    ),
  });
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
const pressRetry = async () =>
  await press(() => document.querySelector<HTMLButtonElement>('[role="alert"] button')?.click());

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
    await openHall(screensOf(kind, { previousPageStays: 0 }));
    session.refusesReads = true;
    setTimeout(() => (session.endsWith = () => new Promise(() => undefined)), justBeforeItReads);
    await refreshOnTheWay();
    expect(await seenFor(1000)).toEqual([""]);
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

  test("is heard on the page the visitor went back to meanwhile", async () => {
    await openHall(screensOf(kind));
    setTimeout(() => (session.isOn = false), justBeforeItReads);
    await refreshOnTheWay();
    await elapse(40);
    await press(() => client.router.back());
    expect(await seenFor(500)).toEqual(["hall", "signin"]);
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
