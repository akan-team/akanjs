import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { act, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";

let { client, drawnWithin, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, drawnWithin, mountFrame } = frame);
});

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const go = (move: () => unknown) => act(async () => void move());
const press = (move: () => unknown) => go(() => VisitorMove.make(() => void move()));
const pressLink = (href: string) => press(() => client.router.push(href));
const back = () => press(() => client.router.back());

let mounted = 0;
let asked: string[] = [];
beforeEach(() => {
  [mounted, asked] = [0, []];
  window.dispatchEvent(new Event("pointerdown"));
});
afterEach(() => act(() => client.resetAuth()));

const Room = ({ id, says }: { id: string; says?: ReactNode }) => {
  const [mount] = useState(() => (mounted += 1));
  return (
    <main data-mount={mount}>
      {`room ${id}`}
      {says}
    </main>
  );
};
const inPlace: PageConfig = { transition: "none", remount: false };
const roomOf = (ms: { [id: string]: number } = {}, screen: Partial<Screen> = {}): Screen => ({
  segment: "room",
  param: "id",
  config: inPlace,
  loading: () => <p>loading</p>,
  draw: async ({ id }: { id: string }) => {
    asked.push(id);
    await wait(ms[id] ?? 100);
    return <Room id={id} />;
  },
  ...screen,
});
const others: Screen[] = [
  { segment: "home", config: { transition: "none" } },
  { segment: "detail", config: { transition: "stack", gesture: true } },
];
let CSR: typeof import("../ui/System/CSR").CSR;
beforeAll(async () => {
  await loadFrame();
  //? happy-dom rejects the animation a slide cancels, so the spring alone moves the pages.
  Object.defineProperty(document.documentElement, "animate", { value: undefined, configurable: true });
  ({ CSR } = await import("../ui/System/CSR"));
});
/** Under the app's own frame, which puts a page left to sleep and holds its address back meanwhile. */
const openAt = async (path: string, room: Screen) => {
  const mountedFrame = mountFrame(path, [room, ...others], {
    draws: (values) => (
      <client.csrContext.Provider value={values}>
        <CSR.Wrapper appName="csrvaluestest" lang="en">
          {null}
        </CSR.Wrapper>
      </client.csrContext.Provider>
    ),
  });
  const page = () => document.querySelector<HTMLElement>('#pageContainers [data-page-type="current"]');
  const frame = {
    ...mountedFrame,
    text: () => page()?.textContent ?? "",
    isErrorShown: () => !!page()?.querySelector('[role="alert"]'),
  };
  await drawnWithin(500);
  /** What the visitor sees over the next while, each once, in order. */
  const seenOver = async (ms: number) => {
    const seen: string[] = [];
    const look = () => {
      if (seen.at(-1) !== frame.text()) seen.push(frame.text());
    };
    look();
    for (let waited = 0; waited < ms; waited += 25) {
      await drawnWithin(25);
      look();
    }
    return seen;
  };
  return { ...frame, seenOver };
};

const each: [string, PageConfig][] = [
  ["mounted anew", { transition: "none" }],
  ["that stays mounted", inPlace],
];
const over: [string, string][] = [
  ["a page that turns in place", "/home"],
  ["a page that slides in", "/detail"],
];

const scroller = () => document.querySelector('[data-page-type="current"] .akan-page-content') as HTMLElement;

test("a room that stays mounted is at its own place by the time the browser may paint it", async () => {
  const places: string[] = [];
  const Placed = ({ id }: { id: string }) => {
    useEffect(() => void places.push(`${id} at ${scroller().scrollTop}`), [id]);
    return <Room id={id} />;
  };
  const draw = async ({ id }: { id: string }) => {
    await wait(100);
    return <Placed id={id} />;
  };
  await openAt("/en/room/a", roomOf({}, { draw }));
  scroller().scrollTop = 700;
  await pressLink("/room/b");
  await drawnWithin(500);
  scroller().scrollTop = 40;
  await back();
  await drawnWithin(500);
  expect(places).toEqual(["a at 0", "b at 0", "a at 700"]);
});

test.each<[string, PageConfig]>([
  ["that turns in place", { transition: "none" }],
  ["that slides in", { transition: "stack" }],
])("a room %s, opened again, is where it was left by the time the browser may paint it", async (_name, config) => {
  const places: string[] = [];
  const Placed = ({ id }: { id: string }) => {
    const { activity } = useContext(client.pageActivityContext);
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const box = root.current?.closest(".akan-page-content");
      if (activity === "current") places.push(`${id} at ${box?.scrollTop}`);
    }, [activity]);
    return <div ref={root}>{id}</div>;
  };
  await openAt("/en/room/a", roomOf({}, { config, draw: ({ id }: { id: string }) => <Placed id={id} /> }));
  scroller().scrollTop = 700;
  await pressLink("/room/b");
  await drawnWithin(800);
  scroller().scrollTop = 40;
  await back();
  await drawnWithin(800);
  await pressLink("/room/b");
  await drawnWithin(800);
  expect(places).toEqual(["a at 0", "b at 0", "a at 700", "b at 40"]);
});

test("a room that stays mounted is read again at each Back, whatever layouts were read with it at first", async () => {
  const layout = {
    ...{ kind: "layout", isAsync: true, paramNames: ["id"] },
    render: async ({ children }: { children: ReactNode }) => <section>{children}</section>,
  };
  const layouts = [{ ...layout, keep: true, paramNames: [] }, layout];
  const { text } = await openAt("/en/room/a", roomOf({}, { layouts }));
  for (const reads of [2, 3]) {
    await pressLink("/room/b");
    await drawnWithin(500);
    await back();
    await drawnWithin(500);
    expect([text(), asked.filter((id) => id === "a").length]).toEqual(["room a", reads]);
  }
});

describe.each(each)("a room %s", (_, config) => {
  /** Room b over `between` over room a, as it is once room b is read. */
  const openBoth = async (between: string, ms: { [id: string]: number }, screen: Partial<Screen> = {}) => {
    const frame = await openAt("/en/room/a", roomOf(ms, { config, ...screen }));
    await pressLink(between);
    await drawnWithin(800);
    await pressLink("/room/b");
    await drawnWithin(800);
    expect([frame.text(), frame.stack()]).toEqual(["room b", ["/en/room/a", `/en${between}`, "/en/room/b"]]);
    return frame;
  };

  test.each(over)("gone back to over %s never shows another room, whatever guards it", async (name, between) => {
    const { text, seenOver } = await openBoth(between, { a: 300 }, { guard: async () => void (await wait(20)) });
    await back();
    await drawnWithin(1500);
    expect([name, text()]).toEqual([name, between.slice(1)]);
    await back();
    const seen = await seenOver(1500);
    expect(seen.at(-1)).toBe("room a");
    expect(seen).not.toContain("room b");
  });

  test("gone back to before it is read out of sight never shows another room", async () => {
    const ms = { a: 100 };
    const { text, seenOver } = await openBoth("/home", ms, { config: { ...config, previousPageStays: 500 } });
    ms.a = 6000;
    await back();
    await drawnWithin(100);
    expect(text()).toBe("home");
    await back();
    expect(await seenOver(3000)).not.toContain("room b");
  });

  test("gone back to while its read hangs is not covered by another room for good", async () => {
    const ms = { a: 100 };
    const { text } = await openBoth("/home", ms, { config: { ...config, previousPageStays: 500 } });
    ms.a = 10_000_000;
    await back();
    await drawnWithin(100);
    await back();
    await drawnWithin(70_000);
    expect(text()).not.toBe("room b");
  });

  test("read out of sight is told its own path", async () => {
    const { text } = await openBoth(
      "/home",
      {},
      {
        draw: async ({ id }: { id: string }) => {
          const path = client.Translator.getRenderPath();
          await wait(50);
          return <Room id={path === `/en/room/${id}` ? id : `${id} told it is ${path}`} />;
        },
      },
    );
    await back();
    await drawnWithin(1000);
    await back();
    await drawnWithin(1000);
    expect(text()).toBe("room a");
  });

  test.each(over)("opened again from %s is read again", async (_name, between) => {
    let messages = 1;
    const draw = async ({ id }: { id: string }) => {
      const read = messages;
      await wait(50);
      return <Room id={`${id} with ${read}`} />;
    };
    const { text, stack } = await openAt("/en/room/a", roomOf({}, { config, draw }));
    expect(text()).toBe("room a with 1");
    await pressLink(between);
    await drawnWithin(800);
    messages = 2;
    await pressLink("/room/a");
    await drawnWithin(1500);
    expect([text(), stack().length]).toEqual(["room a with 2", 3]);
  });

  test.each([
    ["at once", undefined],
    ["sooner than the room", 50],
  ])("gone back to turns with the header of the layout over it, drawn %s", async (_name, headerMs) => {
    const under = (id: string, children: ReactNode) => (
      <section>
        {`header ${id} / `}
        {children}
      </section>
    );
    const layout = {
      ...{ kind: "layout", paramNames: ["id"], isDrawn: true, isAsync: headerMs !== undefined },
      render: ({ params, children }: { params: { id: string }; children: ReactNode }) =>
        headerMs === undefined ? under(params.id, children) : wait(headerMs).then(() => under(params.id, children)),
    };
    const { text, seenOver } = await openAt("/en/room/a", roomOf({ a: 300 }, { config, layouts: [layout] }));
    await pressLink("/room/b");
    await drawnWithin(800);
    expect(text()).toBe("header b / room b");
    await back();
    const seen = await seenOver(1500);
    expect(seen.at(-1)).toBe("header a / room a");
    expect(seen).not.toContain("header a / room b");
  });

  test("keeps its scroll place when the visitor moves on before it is read again", async () => {
    const { text } = await openAt("/en/room/a", roomOf({ a: 300 }, { config }));
    scroller().scrollTop = 700;
    await pressLink("/room/b");
    await drawnWithin(500);
    scroller().scrollTop = 40;
    await back();
    await drawnWithin(100);
    await pressLink("/room/c");
    await drawnWithin(1000);
    await back();
    await drawnWithin(1000);
    expect([text(), scroller().scrollTop]).toEqual(["room a", 700]);
  });

  test("pressed while the page over it slides in does not show the room under that page", async () => {
    const { seenOver } = await openAt("/en/room/a", roomOf({ c: 300 }, { config }));
    await pressLink("/detail");
    await drawnWithin(150);
    await pressLink("/room/c");
    const seen = await seenOver(2000);
    expect(seen.at(-1)).toBe("room c");
    expect(seen).not.toContain("room a");
  });

  test("makes way under a layout that keeps, its guard running again as another room's sends the visitor on", async () => {
    let isShut = false;
    const guard = async ({ id }: { id: string }) => {
      await wait(isShut && id === "c" ? 200 : 20);
      if (isShut && id === "b") client.router.redirect("/home");
    };
    const stays: PageConfig = { ...config, previousPageStays: "untilDrawn" };
    const shell = {
      ...{ kind: "layout", keep: true, paramNames: [], isDrawn: true },
      render: ({ children }: { children: ReactNode }) => <section>{children}</section>,
    };
    const screen = { config: stays, guard: guard as never, layouts: [shell] };
    const { text, seen } = await openAt("/en/room/a", roomOf({ a: 600 }, screen));
    for (const href of ["/room/b", "/room/c"]) {
      await pressLink(href);
      await drawnWithin(500);
    }
    isShut = true;
    await go(() => client.router.refresh());
    await back();
    await drawnWithin(25);
    expect(seen.latest?.phase).toBe("preparing");
    await back();
    await drawnWithin(2000);
    expect(text()).toBe("room a");
  });
});
