import "../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { act, useEffect, useLayoutEffect, useRef, useState } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { FragmentLanding } from "./FragmentLanding";

let { client, drawnWithin, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, drawnWithin, mountFrame } = frame);
});
let CSR: typeof import("../ui/System/CSR").CSR;

//? happy-dom lays nothing out: a page is as long here as its rows make it, and scrolls no further.
const own = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop") as PropertyDescriptor;
const ownHeight = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight") as PropertyDescriptor;
const furthestOf = (box: Element) => box.querySelectorAll("p").length * 100;
beforeAll(async () => {
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: Element) {
      return Math.min((own.get as () => number).call(this), furthestOf(this));
    },
    set(this: Element, to: number) {
      (own.set as (to: number) => void).call(this, Math.min(to, furthestOf(this)));
    },
  });
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get(this: Element) {
      return furthestOf(this);
    },
  });
  await loadFrame();
  //? happy-dom rejects the animation a slide cancels, so the spring alone moves the pages.
  Object.defineProperty(document.documentElement, "animate", { value: undefined, configurable: true });
  ({ CSR } = await import("../ui/System/CSR"));
});
afterAll(() => void Object.defineProperties(Element.prototype, { scrollTop: own, scrollHeight: ownHeight }));

const press = (move: () => unknown) => act(async () => void VisitorMove.make(() => void move()));
const pressLink = (href: string) => press(() => client.router.push(href));
const back = () => press(() => client.router.back());

const lateMs = 1000;
/** The rows the list holds, which change while nobody looks at it, and how the one on screen is told. */
const stored = { rows: 20, tell: (_: number) => undefined as unknown };
beforeEach(() => {
  stored.rows = 20;
  window.dispatchEvent(new Event("pointerdown"));
});
/** Scrolls its page as it is drawn, as a chat does to its end or a day to its present hour. */
const ScrollsTo = ({ top }: { top: number }) => {
  const mark = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    mark.current?.closest(".akan-page-content")?.scrollTo({ top });
  }, [top]);
  return <i ref={mark} />;
};
interface ListProps {
  /** The rows drawn in place of those that are to come. */
  waiting: number;
  /** Where the page scrolls by itself with its rows. */
  goesTo?: number;
}
const List = ({ waiting, goesTo }: ListProps) => {
  const [rows, setRows] = useState(waiting);
  useEffect(() => {
    stored.tell = setRows;
    if (rows !== waiting) return;
    const timer = setTimeout(() => setRows(stored.rows), lateMs);
    return () => clearTimeout(timer);
  }, []);
  return (
    <main>
      {Array.from({ length: rows }, (_, row) => (
        <p key={row}>{row}</p>
      ))}
      {goesTo && rows === 20 ? <ScrollsTo top={goesTo} /> : null}
    </main>
  );
};
const home = { config: { transition: "none", cache: false } } as const;
const openHome = async (list: Screen, further: Screen[] = []) => {
  mountFrame("/en/home", [{ ...home, segment: "home" }, list, ...further], {
    draws: (values) => (
      <client.csrContext.Provider value={values}>
        <CSR.Wrapper appName="csrvaluestest" lang="en">
          {null}
        </CSR.Wrapper>
      </client.csrContext.Provider>
    ),
  });
  await drawnWithin(500);
};
const box = () =>
  [...document.querySelectorAll<HTMLElement>('#pageContainers > [data-page-type="current"]')]
    .at(-1)
    ?.querySelector(".akan-page-content") as HTMLElement;
/** Leaves the list at 900, with a Back, and presses its link again. */
const openAgain = async (waiting: number) => {
  await pressLink("/list");
  await drawnWithin(lateMs + 500);
  box().scrollTop = 900;
  await back();
  await drawnWithin(600);
  await pressLink("/list");
  await drawnWithin(500);
  expect(box().scrollTop).toBe(waiting * 100);
};

const slides: PageConfig = { transition: "stack", cache: false };
const turns: PageConfig = { transition: "none", cache: false };
describe.each<[string, number, PageConfig]>([
  ["slides in", 0, slides],
  ["slides in", 3, slides],
  ["turns in place", 0, turns],
  ["turns in place", 3, turns],
])("a list that %s with %i rows before its own have come", (_, waiting, config) => {
  const list: Screen = { segment: "list", config, draw: () => <List waiting={waiting} /> };
  const standsAt = waiting * 100;

  test("is where it was left once they have, opened again", async () => {
    await openHome(list);
    await openAgain(waiting);
    await drawnWithin(lateMs);
    expect(box().scrollTop).toBe(900);
  });

  test.each(["wheel", "touchstart", "keydown", "pointerdown"])(
    "stays where it is once the visitor has done something there themselves: %s",
    async (type) => {
      await openHome(list);
      await openAgain(waiting);
      window.dispatchEvent(new Event(type));
      await drawnWithin(lateMs);
      expect(box().scrollTop).toBe(standsAt);
    },
  );

  test("keeps the place of a list left again before they have come", async () => {
    await openHome(list);
    await openAgain(waiting);
    await act(async () => window.history.back());
    await drawnWithin(600);
    await pressLink("/list");
    await drawnWithin(lateMs + 500);
    expect(box().scrollTop).toBe(900);
  });

  test("is at its top, opened for the first time", async () => {
    await openHome(list);
    await pressLink("/list");
    await drawnWithin(lateMs + 500);
    expect([furthestOf(box()), box().scrollTop]).toEqual([2000, 0]);
  });

  test.each([2000, 200])("is left to the page itself, where that goes to %i as they come", async (goesTo) => {
    await openHome({ segment: "list", config, draw: () => <List waiting={waiting} goesTo={goesTo} /> });
    await openAgain(waiting);
    await drawnWithin(lateMs);
    expect(box().scrollTop).toBe(goesTo);
  });
});

describe("a list that slides in and waits for its rows before it draws", () => {
  const listOf = (goesTo?: number): Screen => ({
    segment: "list",
    config: slides,
    draw: async () => {
      await new Promise((resolve) => setTimeout(resolve, lateMs));
      return <List waiting={20} goesTo={goesTo} />;
    },
  });

  test("is where it was left once it is drawn, opened again", async () => {
    await openHome(listOf());
    await openAgain(0);
    await drawnWithin(lateMs);
    expect(box().scrollTop).toBe(900);
  });

  test.each([2000, 200])("is left to the page itself, where that goes to %i as it is drawn", async (goesTo) => {
    await openHome(listOf(goesTo));
    await openAgain(0);
    await drawnWithin(lateMs);
    expect(box().scrollTop).toBe(goesTo);
  });
});

describe.each<[string, PageConfig]>([
  ["slides", slides],
  ["turns in place", turns],
])("a list gone back to in an app whose pages %s", (_, config) => {
  const list: Screen = { segment: "list", config, draw: () => <List waiting={3} /> };
  const further = Array.from({ length: 10 }, (_, at): Screen => ({ segment: `page${at}`, config }));
  /** Leaves the list at 900, `pages` pages further on. */
  const leave = async (pages: number) => {
    await openHome(list, further);
    await pressLink("/list");
    await drawnWithin(lateMs + 500);
    box().scrollTop = 900;
    for (const { segment } of further.slice(0, pages)) {
      await pressLink(`/${segment}`);
      await drawnWithin(600);
    }
  };
  const at = () => [window.location.pathname, box().scrollTop];

  test.each([1, 2, 4])("is at its place at once from %i pages on, where it has stayed mounted", async (pages) => {
    await leave(pages);
    for (let page = 1; page < pages; page += 1) {
      await back();
      await drawnWithin(600);
    }
    const starts = spyOn(FragmentLanding, "start");
    await back();
    await drawnWithin(600);
    expect(at()).toEqual(["/en/list", 900]);
    expect(starts).not.toHaveBeenCalled();
    starts.mockRestore();
  });

  test("stands at its own end where it has grown shorter meanwhile, and stays there as it grows again", async () => {
    await leave(1);
    await act(async () => stored.tell(5));
    await back();
    await drawnWithin(600);
    expect(at()).toEqual(["/en/list", 500]);
    await act(async () => stored.tell(20));
    await drawnWithin(600);
    expect(at()).toEqual(["/en/list", 500]);
  });

  test.each([5, 6, 10])("is at its place from %i pages on, where it is drawn anew", async (pages) => {
    await leave(pages);
    for (let page = 0; page < pages; page += 1) {
      await back();
      await drawnWithin(600);
    }
    await drawnWithin(lateMs);
    expect(at()).toEqual(["/en/list", 900]);
  });

  test("is so too gone back to in one move", async () => {
    await leave(6);
    await act(async () => window.history.go(-6));
    await drawnWithin(lateMs + 600);
    expect(at()).toEqual(["/en/list", 900]);
  });

  test("stays at its own end, drawn anew, once the visitor has pressed there", async () => {
    await leave(6);
    stored.rows = 5;
    await act(async () => window.history.go(-6));
    await drawnWithin(lateMs + 600);
    expect(at()).toEqual(["/en/list", 500]);
    window.dispatchEvent(new Event("pointerdown"));
    await act(async () => stored.tell(20));
    await drawnWithin(600);
    expect(at()).toEqual(["/en/list", 500]);
  });
});

describe.each<[string, PageConfig]>([
  ["slides", slides],
  ["turns in place", turns],
])("a list turned to another language in an app whose pages %s", (_, config) => {
  const at = () => [window.location.pathname, box().scrollTop];
  const turnTo = async (lang: string) => {
    await press(() => client.router.setLang(lang));
    await drawnWithin(lateMs + 600);
  };

  test.each([3, 20])(
    "stays where it was, with %i rows at first, whatever place it had in that language",
    async (rows) => {
      await openHome({ segment: "list", config, draw: () => <List waiting={rows} /> });
      await pressLink("/list");
      await drawnWithin(lateMs + 500);
      box().scrollTop = 900;
      await turnTo("ko");
      expect(at()).toEqual(["/ko/list", 900]);
      box().scrollTop = 400;
      await turnTo("en");
      expect(at()).toEqual(["/en/list", 400]);
    },
  );

  test("stays where it is as the language it is in is chosen again", async () => {
    await openHome({ segment: "list", config, draw: () => <List waiting={20} /> });
    await pressLink("/list");
    await drawnWithin(lateMs + 500);
    box().scrollTop = 900;
    await turnTo("en");
    expect(at()).toEqual(["/en/list", 900]);
  });
});
