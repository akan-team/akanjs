import "../test/registerDom";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { PageConfig, RouteOptions } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act, type ReactNode, useEffect } from "react";
import { VisitorMove } from "../client/visitorMove";
import { l } from "../ui/testHelpers.fixture";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { traversalMs, WalkHistory } from "./walkHistory.fixture";

let { client, elapse, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, elapse, mountFrame } = frame);
});
const quiet = spyOn(Logger, "error");
let CSR: typeof import("../ui/System/CSR").CSR;
let Layout: typeof import("../ui/Layout").Layout;
let history: WalkHistory;
beforeAll(async () => {
  quiet.mockImplementation(() => undefined);
  await loadFrame();
  const fetch = { instance: { jwt: null }, setJwt: () => undefined, setOrigin: () => undefined };
  client.registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch } as never);
  //? happy-dom rejects the animation a slide cancels, so the spring alone moves the pages.
  Object.defineProperty(document.documentElement, "animate", { value: undefined, configurable: true });
  ({ CSR } = await import("../ui/System/CSR"));
  ({ Layout } = await import("../ui/Layout"));
  history = new WalkHistory();
});
afterAll(() => {
  history.restore();
  quiet.mockRestore();
});

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const press = (move: () => unknown) => act(async () => void VisitorMove.make(() => void move()));
const push = (href: string) => press(() => client.router.push(href));
const back = () => press(() => client.router.back());
const browser = (step: "back" | "forward") => () => press(() => window.history[step]());

/** How long each room is read from now on, or how that fails. */
type Answers = { [id: string]: number | "down" | "broken" | "never" };
const Broken = () => {
  throw new Error("the room breaks as it is drawn");
};
const roomOf = (config: PageConfig, answers: Answers = {}, screen: Partial<Screen> = {}): Screen => ({
  ...{ segment: "room", param: "id", config, loading: () => <em>loading</em> },
  draw: async ({ id }: { id: string }) => {
    const { [id]: answer = 50 } = answers;
    if (answer === "never") await new Promise(() => undefined);
    await wait(typeof answer === "number" ? answer : 50);
    if (answer === "down") throw new Error("the room is down");
    if (answer === "broken") return <Broken />;
    return <main>{id}</main>;
  },
  ...screen,
});
const others: Screen[] = [
  { segment: "home", config: { transition: "none" } },
  { segment: "detail", config: { transition: "stack", gesture: true } },
];

interface OpenOption {
  /** How long the browser takes to land a Back. */
  lagMs?: number;
  before?: string[];
}
const openAt = async (path: string, room: Screen, { lagMs = traversalMs, before }: OpenOption = {}) => {
  window.dispatchEvent(new Event("pointerdown"));
  history.lagMs = lagMs;
  history.open(path, before);
  const { stack } = mountFrame(path, [room, ...others], {
    draws: (values) => (
      <client.csrContext.Provider value={values}>
        <CSR.Wrapper appName="csrvaluestest" lang="en">
          {null}
        </CSR.Wrapper>
      </client.csrContext.Provider>
    ),
  });
  /** The address, and what is drawn under it. */
  const line = () => {
    const page = document.querySelector('#pageContainers > [data-page-type="current"]');
    const drawn = page?.querySelector("main")?.textContent;
    const inPlace = page?.querySelector('[role="alert"]') ? "notice" : page?.querySelector("em")?.textContent;
    return `${window.location.pathname.split("/").at(-1)}: ${drawn ?? inPlace}`;
  };
  const passes = async (ms: number, step = 5) => {
    const seen = [line()];
    for (let waited = 0; waited < ms; waited += step) {
      await elapse(step);
      if (seen.at(-1) !== line()) seen.push(line());
    }
    return seen;
  };
  await passes(400);
  return { stack, passes };
};

const staysMounted: PageConfig = { transition: "none", remount: false };
describe.each<[string, PageConfig]>([
  ["mounted anew", { transition: "none" }],
  ["that stays mounted", staysMounted],
])("the way back between two rooms %s", (_, config) => {
  test.each([4, 40, 80])(
    "is gone twice by two presses 30 ms apart, the browser taking %i ms for each",
    async (lagMs) => {
      const { passes, stack } = await openAt("/en/room/a", roomOf(config), { lagMs });
      for (const room of ["/room/b", "/room/c"]) {
        await push(room);
        await passes(400);
      }
      expect(stack()).toEqual(["/en/room/a", "/en/room/b", "/en/room/c"]);
      await back();
      await passes(30);
      await back();
      expect((await passes(1500)).at(-1)).toBe("a: a");
      expect(stack()).toEqual(["/en/room/a"]);
    },
  );

  test.each<[string, Answers[string]]>([
    ["still loading", 3000],
    ["that cannot be read", "down"],
    ["that breaks as it is drawn", "broken"],
  ])("from a room %s leaves nothing of that room under the address of the other", async (_name, answer) => {
    const answers: Answers = { b: answer };
    const { passes } = await openAt("/en/room/a", roomOf(config, answers));
    await push("/room/b");
    await passes(2600);
    answers.a = 1200;
    await back();
    await passes(10);
    const seen = await passes(6000);
    expect(seen.filter((line) => line !== "a: loading")).toEqual(["a: a"]);
  });

  test.each<[string, PageConfig]>([
    ["for the time it does by default", {}],
    ["for a time of its own", { previousPageStays: 5000 }],
    ["`untilDrawn`", { previousPageStays: "untilDrawn" }],
  ])("to a room that never answers is not covered by the room left for good, which stays %s", async (_name, stays) => {
    const answers: Answers = {};
    const { passes } = await openAt("/en/room/a", roomOf({ ...config, ...stays }, answers));
    await push("/room/b");
    await passes(400);
    answers.a = "never";
    await back();
    await passes(2100);
    expect(await passes(2000)).not.toContain("a: b");
    expect((await passes(90_000, 500)).at(-1)).not.toBe("a: b");
  });

  test("to a room that cannot be read by now is not covered by the room left", async () => {
    const answers: Answers = {};
    const { passes } = await openAt("/en/room/a", roomOf(config, answers));
    await push("/room/b");
    await passes(400);
    answers.a = "down";
    await back();
    expect((await passes(500)).at(-1)).not.toBe("a: b");
  });

  test("to a room that sends the visitor on by now ends where it does", async () => {
    let isClosed = false;
    const guard = async ({ id }: { id: string }) => {
      await wait(30);
      if (isClosed && id === "a") client.router.redirect("/home");
    };
    const { passes } = await openAt("/en/room/a", roomOf(config, {}, { guard }));
    await push("/room/b");
    await passes(400);
    isClosed = true;
    await back();
    expect((await passes(2500)).at(-1)).toBe("home: home");
  });

  test("to a room a link leads to as well, pressed before it is drawn, opens it once", async () => {
    const answers: Answers = {};
    const { passes, stack } = await openAt("/en/room/a", roomOf(config, answers));
    await push("/room/b");
    await passes(400);
    answers.a = 900;
    await back();
    await passes(100);
    await push("/room/a");
    expect((await passes(2500)).at(-1)).toBe("a: a");
    expect(stack()).toEqual(["/en/room/a"]);
  });

  test("over a page between them, and forward again, shows each under its own address", async () => {
    const { passes } = await openAt("/en/room/a", roomOf(config));
    await push("/detail");
    await passes(800);
    await push("/room/b");
    await passes(800);
    const seen: string[] = [];
    for (const move of [back, back, browser("forward"), browser("forward")]) {
      await move();
      seen.push(...(await passes(1200)));
    }
    expect(seen.filter((line) => /^\w: \w$/.test(line) && line[0] !== line[3])).toEqual([]);
    expect(seen.at(-1)).toBe("b: b");
  });

  test.each([4, 60])("over entries from before a reload shows each, the browser taking %i ms", async (lagMs) => {
    const before = ["/en/room/a", "/en/room/b"];
    const { passes } = await openAt("/en/room/c", roomOf(config, { a: 600 }), { lagMs, before });
    const ends: string[] = [];
    for (const step of ["back", "back", "forward", "forward"] as const) {
      await browser(step)();
      ends.push((await passes(1500)).at(-1) ?? "");
    }
    expect(ends).toEqual(["b: b", "a: a", "b: b", "c: c"]);
  });
});

describe.each<[string, PageConfig]>([
  ["mounted anew", { transition: "none" }],
  ["that stays mounted", staysMounted],
])("beside a tab bar, a room %s", (_, config) => {
  const tabs = [
    { name: "Home", href: "/home" },
    { name: "Room", href: "/room/a" },
  ];
  const wrap = (page: ReactNode) => (
    <>
      <Layout.BottomTab tabs={tabs} />
      {page}
    </>
  );
  const inShort: PageConfig = { ...config, previousPageStays: 200 };

  test.each<[string, Answers[string], string]>([
    ["drawn in time", 150, "b: b"],
    ["slower than the one before may stay", 1500, "b: b"],
    ["that never answers", "never", "b: loading"],
    ["that cannot be read", "down", "b: notice"],
  ])("is shown under its own address as it is opened, %s", async (_name, answer, end) => {
    const { passes } = await openAt("/en/room/a", roomOf(inShort, { b: answer }, { wrap }));
    await push("/room/b");
    const seen = await passes(3000);
    expect(seen).not.toContain("b: a");
    expect(seen.at(-1)).toBe(end);
  });

  test("slow to be read again is not covered by the one it is gone back to from", async () => {
    const answers: Answers = {};
    const { passes } = await openAt("/en/room/a", roomOf(inShort, answers, { wrap }));
    await push("/room/b");
    await passes(400);
    answers.a = 1500;
    await back();
    await passes(250);
    expect(await passes(2000)).not.toContain("a: b");
  });
});

test("a room that stays mounted and broke once stands in for a slow one again, drawn since", async () => {
  const answers: Answers = { b: "broken" };
  const { passes } = await openAt("/en/room/a", roomOf(staysMounted, answers));
  await push("/room/b");
  await passes(400);
  await back();
  await passes(400);
  answers.b = 50;
  await browser("forward")();
  expect(await passes(400)).toEqual(["a: a", "b: a", "b: b"]);
  answers.a = 900;
  await back();
  expect(await passes(1200)).toEqual(["b: b", "a: b", "a: a"]);
});

test("a room that stays mounted is read again as it is gone back to: with the server away, that is a notice", async () => {
  const answers: Answers = {};
  const { passes } = await openAt("/en/room/a", roomOf(staysMounted, answers));
  await push("/room/b");
  await passes(400);
  answers.a = "down";
  await back();
  expect(await passes(500)).toEqual(["b: b", "a: b", "a: notice"]);
});

describe("an address that a room which stays mounted writes on a timer", () => {
  const openWriter = async (answers: Answers, options?: RouteOptions) => {
    const Writer = ({ id }: { id: string }) => {
      useEffect(() => {
        if (id !== "b") return;
        let written = 0;
        const timer = setInterval(() => void client.router.replace(`/room/b?n=${(written += 1)}`, options), 50);
        return () => clearInterval(timer);
      }, [id]);
      return <main>{id}</main>;
    };
    const draw = async ({ id }: { id: string }) => {
      await wait(Number(answers[id] ?? 20));
      return <Writer id={id} />;
    };
    const opened = await openAt("/en/room/a", roomOf(staysMounted, answers, { draw: draw as Screen["draw"] }));
    await push("/room/b");
    await opened.passes(120);
    return opened;
  };

  test("never takes the entry of the one gone back to, whenever that takes over", async () => {
    const answers: Answers = {};
    const { passes, stack } = await openWriter(answers, { shallow: true });
    const ends: string[] = [];
    for (let round = 0; round < 25; round += 1) {
      answers.a = 60 + round * 2;
      await back();
      ends.push((await passes(400)).at(-1) ?? "", ...stack());
      await push("/room/b");
      await passes(120);
    }
    expect([...new Set(ends)]).toEqual(["a: a", "/en/room/a"]);
  });

  test("does not either where that address is to be read anew", async () => {
    const answers: Answers = { a: 225 };
    const { passes, stack } = await openWriter(answers);
    await back();
    await passes(20);
    expect((await passes(600)).at(-1)).toBe("a: a");
    expect(stack()).toEqual(["/en/room/a"]);
  });
});

test("a room gone back to that sends the visitor to the one they left by a `replace` is gone from once", async () => {
  let asked = 0;
  const guard = async ({ id }: { id: string }) => {
    await wait(30);
    if (id === "a" && (asked += 1) > 1) void client.router.replace("/room/b");
  };
  const { passes, stack } = await openAt("/en/room/a", roomOf(staysMounted, {}, { guard }));
  await push("/room/b");
  await passes(400);
  await back();
  expect((await passes(1500)).at(-1)).toBe("b: b");
  expect([asked, stack()]).toEqual([2, ["/en/room/b"]]);
});

describe("a room that stays mounted and sends the visitor on by a `replace` as it comes on screen", () => {
  const openSender = async (sends: (id: string) => string | null) => {
    const Sender = ({ id }: { id: string }) => {
      useEffect(() => {
        const href = sends(id);
        if (href) void client.router.replace(href);
      }, [id]);
      return <main>{id}</main>;
    };
    const draw = async ({ id }: { id: string }) => {
      await wait(20);
      return <Sender id={id} />;
    };
    return await openAt("/en/room/a", roomOf(staysMounted, {}, { draw: draw as Screen["draw"] }));
  };

  test("takes them back to the one it was opened from", async () => {
    const { passes, stack } = await openSender((id) => (id === "b" ? "/room/a" : null));
    await push("/room/b");
    expect((await passes(600)).at(-1)).toBe("a: a");
    expect(stack()).not.toContain("/en/room/b");
  });

  test("or to the one gone back from", async () => {
    let isClosed = false;
    const { passes, stack } = await openSender((id) => (id === "a" && isClosed ? "/room/b" : null));
    await push("/room/b");
    await passes(400);
    isClosed = true;
    await back();
    expect((await passes(600)).at(-1)).toBe("b: b");
    expect(stack()).toEqual(["/en/room/b"]);
  });
});
