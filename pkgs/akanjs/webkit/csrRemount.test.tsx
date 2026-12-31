import "../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act, type ReactNode, useState } from "react";
import { VisitorMove } from "../client/visitorMove";
import { AheadRuns } from "./AheadRuns";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { CsrHead } from "./CsrHead";

let { client, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, drawnWithin, elapse, mountFrame } = frame);
  }),
);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const go = (move: () => unknown) => act(async () => void move());
const press = (move: () => unknown) => go(() => VisitorMove.make(() => void move()));
const pressLink = (href: string) => press(() => client.router.push(href));

/** How often a room was mounted, what each asked the server for, and each draw: the address over the room drawn. */
let mounted = 0;
let asked: string[] = [];
let drawn: string[] = [];
beforeEach(() => {
  [mounted, asked, drawn] = [0, [], []];
  window.dispatchEvent(new Event("pointerdown"));
});
afterEach(() => act(() => client.resetAuth()));

const Draft = () => {
  const [words, setWords] = useState(0);
  return <i onClick={() => setWords(words + 1)}>{` draft ${words}`}</i>;
};
const Room = ({ id, says }: { id: string; says?: ReactNode }) => {
  const [mount] = useState(() => (mounted += 1));
  const [presses, setPresses] = useState(0);
  const { location } = client.usePathCtx();
  drawn.push(`${location.pathname.split("/").at(-1)}>${id}`);
  return (
    <main>
      <h1 onClick={() => setPresses(presses + 1)}>{`room ${id}`}</h1>
      {` mount ${mount} presses ${presses}`}
      <Draft key={id} />
      {says}
    </main>
  );
};

const inPlace: PageConfig = { transition: "none", remount: false };
/** A room answers after the time `ms` gives it, and `on` may do something else than draw it. */
const roomOf = (
  { ms = {}, on = {} }: { ms?: { [id: string]: number }; on?: { [id: string]: () => unknown } } = {},
  screen: Partial<Screen> = {},
): Screen => ({
  segment: "room",
  param: "id",
  config: inPlace,
  loading: () => <p>loading</p>,
  draw: async ({ id }: { id: string }) => {
    asked.push(id);
    await wait(ms[id] ?? 100);
    const act = on[id];
    return act ? ((await act()) as ReactNode) : <Room id={id} />;
  },
  ...screen,
});
const others: Screen[] = [
  { segment: "signin", config: { transition: "none" } },
  { segment: "home", config: { transition: "none" } },
];
const openAt = async (path: string, room: Screen) => {
  const frame = mountFrame(path, [room, ...others]);
  await drawnWithin(500);
  const click = (selector: string) =>
    act(async () =>
      frame.container
        .querySelector<HTMLElement>(`[data-page-type="current"] ${selector}`)
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
  const keys = () => frame.seen.latest?.stackEntries.map(({ key }) => key.replace(/\w+-\d+/g, "#"));
  return { ...frame, click, keys };
};
/** Every draw had the address of the room it drew. */
const isInStep = () => drawn.every((draw) => new Set(draw.split(">")).size === 1);

describe("a move to another address of a page that stays mounted (`remount: false`)", () => {
  test("draws it in the same instance, with its address in the same frame, and what a `key` names anew", async () => {
    const { text, stack, click, keys } = await openAt("/en/room/a", roomOf({ ms: { b: 300 } }));
    await click("h1");
    await click("i");
    expect(text()).toBe("room a mount 1 presses 1 draft 1");

    await pressLink("/room/b");
    await drawnWithin(200);
    expect([text(), keys()]).toEqual(["room a mount 1 presses 1 draft 1", ["#", "# ahead of #"]]);
    await drawnWithin(200);
    expect(text()).toBe("room b mount 1 presses 1 draft 0");
    expect([stack(), keys()]).toEqual([["/en/room/a", "/en/room/b"], ["#"]]);
    expect([asked, isInStep()]).toEqual([["a", "b"], true]);
  });

  const today: [string, PageConfig][] = [
    ["without the option", { transition: "none" }],
    ["with `remount: true`", { transition: "none", remount: true }],
  ];
  test.each(today)("mounts it anew %s", async (_, config) => {
    const { text, click, keys } = await openAt("/en/room/a", roomOf({}, { config }));
    await click("h1");
    await pressLink("/room/b");
    expect(keys()?.some((key) => key.includes("ahead"))).toBe(false);
    await drawnWithin(300);
    expect(text()).toBe("room b mount 2 presses 0 draft 0");
  });

  test("goes the same way by a `replace`, which leaves no entry behind", async () => {
    const { text, stack, click } = await openAt("/en/room/a", roomOf({ ms: { b: 300 } }));
    await click("h1");
    await go(() => client.router.replace("/room/b"));
    await drawnWithin(200);
    expect(text()).toBe("room a mount 1 presses 1 draft 0");
    await drawnWithin(200);
    expect([text(), stack(), isInStep()]).toEqual(["room b mount 1 presses 1 draft 0", ["/en/room/b"], true]);
  });

  test.each([...today, ["with it", inPlace] as const])(
    "a `shallow` replace writes the address of the room on screen at once, whatever its room takes: %s",
    async (_, config) => {
      const { text, stack, seen } = await openAt("/en/room/a", roomOf({}, { config }));
      await go(() => client.router.replace("/room/b", { shallow: true }));
      await drawnWithin(25);
      expect([stack(), seen.latest?.phase]).toEqual([["/en/room/b"], "idle"]);
      await drawnWithin(200);
      expect(text()).toBe("room b mount 1 presses 0 draft 0");
    },
  );

  test("draws a query of its own at once, as any page does", async () => {
    const { text, keys } = await openAt("/en/room/a", roomOf({}, { search: "tab" }));
    await pressLink("/room/a?tab=files");
    expect(keys()).toEqual(["#"]);
    await drawnWithin(200);
    expect([text(), asked]).toEqual(["room a mount 1 presses 0 draft 0", ["a", "a"]]);
  });

  test("of four quick presses, the last one alone counts, and nothing of the others is left", async () => {
    const { text, stack, click, keys, seen } = await openAt("/en/room/a", roomOf());
    await click("h1");
    const passed: (string | undefined)[] = [];
    for (const id of ["b", "c", "d", "e"]) {
      await pressLink(`/room/${id}`);
      await drawnWithin(50);
      expect(keys()).toEqual(["#", "# ahead of #"]);
      passed.push(seen.latest?.pendingLocation?.entryId);
    }
    await drawnWithin(400);
    expect([text(), stack()]).toEqual(["room e mount 1 presses 1 draft 0", ["/en/room/a", "/en/room/e"]]);
    expect([asked, isInStep(), keys()]).toEqual([["a", "b", "c", "d", "e"], true, ["#"]]);
    expect(passed.map((entryId) => AheadRuns.of(entryId, 0))).toEqual([null, null, null, null]);
  });

  test("is given up by a Back, which leaves the page as it was", async () => {
    const { text, stack, click, keys } = await openAt("/en/room/a", roomOf());
    await click("i");
    await pressLink("/room/b");
    await drawnWithin(50);
    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text(), stack(), keys()]).toEqual(["room a mount 1 presses 0 draft 1", ["/en/room/a"], ["#"]]);
  });

  test("from a page over it is an instance of its own, and Back shows the first room as it was left", async () => {
    const { text, stack, click } = await openAt("/en/room/a", roomOf({ ms: { b: 300 } }));
    await click("i");
    await pressLink("/home");
    await drawnWithin(100);
    await pressLink("/room/b");
    await drawnWithin(200);
    expect(text()).toBe("home");
    await drawnWithin(200);
    expect(text()).toBe("room b mount 2 presses 0 draft 0");
    expect(stack()).toEqual(["/en/room/a", "/en/home", "/en/room/b"]);
    await press(() => client.router.back());
    await press(() => client.router.back());
    expect([text(), asked]).toEqual(["room a mount 1 presses 0 draft 1", ["a", "b"]]);
  });

  test("opened from another page and left for a third address before it is drawn, draws that one alone", async () => {
    const { text, stack } = await openAt("/en/home", roomOf());
    await pressLink("/room/a");
    await drawnWithin(50);
    await pressLink("/room/b");
    await drawnWithin(300);
    expect([text(), stack()]).toEqual(["room b mount 1 presses 0 draft 0", ["/en/home", "/en/room/b"]]);
    expect(isInStep()).toBe(true);
  });

  test("draws a render that waits for nothing at once", async () => {
    const draw = ({ params }: { params: { id: string } }) => <Room id={params.id} />;
    const { text, seen } = await openAt("/en/room/a", roomOf({}, { sync: true, draw: draw as never }));
    await pressLink("/room/b");
    expect([text(), isInStep()]).toEqual(["room b mount 1 presses 0 draft 0", true]);
    await press(() => client.router.back());
    expect([text(), isInStep()]).toEqual(["room a mount 1 presses 0 draft 0", true]);
    expect(seen.latest?.stackEntries).toHaveLength(1);
  });

  test("draws nothing of the one before once its guards take longer than that may stay", async () => {
    const draw = ({ params }: { params: { id: string } }) => <Room id={params.id} />;
    const guard = async () => void (await wait(300));
    const config = { ...inPlace, previousPageStays: 100 };
    const { text } = await openAt("/en/room/a", roomOf({}, { sync: true, draw: draw as never, guard, config }));
    await pressLink("/room/b");
    await drawnWithin(200);
    expect(text()).toBe("");
    await drawnWithin(200);
    expect([text().slice(0, 6), isInStep()]).toEqual(["room b", true]);
  });

  test("draws it once its guards have let the visitor in, and not over the one before", async () => {
    const draw = ({ params }: { params: { id: string } }) => <Room id={params.id} />;
    const guard = async () => void (await wait(100));
    const { text } = await openAt("/en/room/a", roomOf({}, { sync: true, draw: draw as never, guard }));
    await pressLink("/room/b");
    await drawnWithin(50);
    expect(text()).toBe("room a mount 1 presses 0 draft 0");
    await drawnWithin(200);
    expect([text(), isInStep()]).toEqual(["room b mount 1 presses 0 draft 0", true]);
    await press(() => client.router.back());
    await drawnWithin(50);
    expect(text()).toStartWith("room b");
    await drawnWithin(150);
    expect([text(), isInStep()]).toEqual(["room a mount 1 presses 0 draft 0", true]);
  });
});

describe("the next address, while the one before is on screen", () => {
  test("is refused by its guard: the visitor is sent on from there, and Back finds the room as it was", async () => {
    const guard = async ({ id }: { id: string }) => {
      await wait(50);
      if (id === "closed") client.router.redirect("/signin");
    };
    const { text, stack, click } = await openAt("/en/room/a", roomOf({}, { guard: guard as never }));
    await click("i");
    await pressLink("/room/closed");
    await drawnWithin(400);
    expect([text(), stack(), asked]).toEqual(["signin", ["/en/room/a", "/en/signin"], ["a"]]);
    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text(), isInStep()]).toEqual(["room a mount 1 presses 0 draft 1", true]);
  });

  test("is refused once it is on screen, its room too slow: the visitor is sent on from there, asked once", async () => {
    let asks = 0;
    const guard = async ({ id }: { id: string }) => {
      if (id !== "closed") return;
      asks += 1;
      await wait(500);
      client.router.redirect("/signin");
    };
    const config = { ...inPlace, previousPageStays: 100 };
    const { text, stack } = await openAt("/en/room/a", roomOf({}, { config, guard: guard as never }));
    await pressLink("/room/closed");
    await drawnWithin(200);
    expect(text()).toBe("loading");
    await drawnWithin(600);
    expect([text(), stack(), asks]).toEqual(["signin", ["/en/room/a", "/en/signin"], 1]);
  });

  test("redirects to a third of the page: that one is drawn, in the same instance", async () => {
    const { text, stack, click } = await openAt(
      "/en/room/a",
      roomOf({ on: { old: () => client.router.redirect("/room/new") } }),
    );
    await click("h1");
    await pressLink("/room/old");
    await drawnWithin(600);
    expect([text(), stack()]).toEqual(["room new mount 1 presses 1 draft 0", ["/en/room/a", "/en/room/new"]]);
    expect([asked, isInStep()]).toEqual([["a", "old", "new"], true]);
  });

  test("is not found: its view comes in place of the room, and Back draws the room again", async () => {
    const { text, stack } = await openAt("/en/room/a", roomOf({ on: { gone: () => client.router.notFound() } }));
    await pressLink("/room/gone");
    await drawnWithin(600);
    expect(text()).toStartWith("missing");
    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text().slice(0, 6), stack()]).toEqual(["room a", ["/en/room/a"]]);
    expect(isInStep()).toBe(true);
  });

  test("fails: the notice takes the room's place with the address, and is asked again by its button alone", async () => {
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    let isUp = false;
    const broken = () => {
      if (isUp) return <Room id="broken" />;
      throw new Error("the room is down");
    };
    const { text, isErrorShown, container, seen } = await openAt("/en/room/a", roomOf({ on: { broken } }));
    await pressLink("/room/broken");
    await drawnWithin(50);
    expect(text()).toStartWith("room a");
    await drawnWithin(200);
    expect([isErrorShown(), text().includes("room a")]).toEqual([true, false]);
    expect([seen.latest?.location.pathname, asked]).toEqual(["/en/room/broken", ["a", "broken"]]);
    expect(logged.mock.calls.filter(([line]) => String(line).includes("the room is down"))).toHaveLength(1);

    isUp = true;
    await act(async () => container.querySelector<HTMLElement>('[data-page-type="current"] button')?.click());
    await drawnWithin(50);
    expect(text()).toBe("loading");
    await drawnWithin(200);
    expect([isErrorShown(), text().slice(0, 11), isInStep()]).toEqual([false, "room broken", true]);
    logged.mockRestore();
  });

  test("fails once it is on screen, its room too slow: that is logged once", async () => {
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const b = () => {
      throw new Error("the room is down");
    };
    const config = { ...inPlace, previousPageStays: 100 };
    const { text, isErrorShown } = await openAt("/en/room/a", roomOf({ ms: { b: 500 }, on: { b } }, { config }));
    await pressLink("/room/b");
    await drawnWithin(200);
    expect(text()).toBe("loading");
    await drawnWithin(400);
    expect(isErrorShown()).toBe(true);
    expect(logged.mock.calls.filter(([line]) => String(line).includes("the room is down"))).toHaveLength(1);
    logged.mockRestore();
  });

  test("fails as it is gone back to: asked again by its button, it shows its loading view, not the room left", async () => {
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const on: { [id: string]: () => unknown } = {};
    const { text, isErrorShown, container } = await openAt("/en/room/a", roomOf({ on }));
    await pressLink("/room/b");
    await drawnWithin(300);
    on.a = () => {
      throw new Error("the room is down");
    };
    await press(() => client.router.back());
    await drawnWithin(200);
    expect(isErrorShown()).toBe(true);
    delete on.a;
    await act(async () => container.querySelector<HTMLElement>('[data-page-type="current"] button')?.click());
    await drawnWithin(50);
    expect(text()).toBe("loading");
    await drawnWithin(200);
    expect(text()).toStartWith("room a");
    logged.mockRestore();
  });

  test("fails as the line is gone: it is drawn by itself once the line is back", async () => {
    let isDown = true;
    const b = () => {
      if (isDown) throw Object.assign(new Error("offline"), { error: "base.error.serverUnreachable" });
      return <Room id="b" />;
    };
    const { text, isErrorShown } = await openAt("/en/room/a", roomOf({ on: { b } }));
    await pressLink("/room/b");
    await drawnWithin(200);
    expect(isErrorShown()).toBe(true);
    isDown = false;
    await act(async () => void window.dispatchEvent(new Event("online")));
    await drawnWithin(200);
    expect([isErrorShown(), text().slice(0, 6)]).toEqual([false, "room b"]);
  });

  test("throws as React draws it: the notice comes with its address, and the next room is drawn after it", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = () => {
      throw new Error("no such widget");
    };
    const { text, isErrorShown, seen } = await openAt("/en/room/a", roomOf({ on: { broken: () => <Broken /> } }));
    await pressLink("/room/broken");
    await drawnWithin(300);
    expect([isErrorShown(), seen.latest?.location.pathname]).toEqual([true, "/en/room/broken"]);
    await pressLink("/room/c");
    await drawnWithin(300);
    expect([isErrorShown(), text().slice(0, 6)]).toEqual([false, "room c"]);
    logged.mockRestore();
  });

  test("draws nothing: nothing of the room before is left under its address", async () => {
    const { text } = await openAt("/en/room/a", roomOf({ on: { empty: () => null } }));
    await pressLink("/room/empty");
    await drawnWithin(2500);
    expect(text()).toBe("loading");
  });
});

describe("a page that stays mounted, as somebody signs in or out", () => {
  const jwtOf = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
  const nameOf = () => (client.getAuthToken() ? "mina's" : "nobody's");
  const says = (id: string) => () => <Room id={id} says={` ${nameOf()}`} />;

  test("during a move: what was read for the account before is never drawn, and the next is read once more", async () => {
    const { text, seen } = await openAt("/en/room/a", roomOf({ on: { a: says("a"), b: says("b") } }));
    expect(text()).toEndWith("nobody's");
    await pressLink("/room/b");
    await drawnWithin(75);
    act(() => client.setAuth({ jwt: jwtOf("mina") }));
    expect(text()).toEndWith("nobody's");
    await drawnWithin(300);
    expect([text(), asked]).toEqual(["room b mount 2 presses 0 draft 0 mina's", ["a", "b", "b"]]);
    expect(isInStep()).toBe(true);

    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text(), seen.latest?.location.pathname]).toEqual(["room a mount 2 presses 0 draft 0 mina's", "/en/room/a"]);
  });

  test("during a Back: the room left goes at once, and is not read for the new account", async () => {
    const { text } = await openAt("/en/room/a", roomOf({ on: { a: says("a"), b: says("b") } }));
    await pressLink("/room/b");
    await drawnWithin(300);
    await press(() => client.router.back());
    await drawnWithin(50);
    expect(text()).toStartWith("room b");
    act(() => client.setAuth({ jwt: jwtOf("mina") }));
    expect(text()).toBe("loading");
    await drawnWithin(300);
    expect([text().slice(0, 6), text().endsWith("mina's"), asked.at(-1)]).toEqual(["room a", true, "a"]);
    expect(asked.filter((id) => id === "b")).toHaveLength(1);
  });
});

describe("what a visitor hears of a move between two addresses of a page that stays mounted", () => {
  const regions: ShadowRoot[] = [];
  const attachShadow = Element.prototype.attachShadow;
  const shadows = spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
    const root = attachShadow.call(this, init);
    regions.push(root);
    return root;
  });
  beforeAll(async () => void (await import("../client/pageGuide")));
  afterAll(() => shadows.mockRestore());
  const said = () => regions.at(-1)?.textContent;

  test("the title, the focus and the word to a screen reader come with the room, on the way there and back", async () => {
    document.title = process.env.AKAN_PUBLIC_APP_NAME ?? "";
    window.history.replaceState(null, "", "/en/room/a");
    CsrHead.begin();
    const head = ({ id }: { id: string }) => <title>{`Room ${id}`}</title>;
    const links = (id: string) => () => (
      <Room
        id={id}
        says={["a", "b"].map((to) => (
          <a key={to} id={`to-${to}`} href={`/en/room/${to}`}>
            {to}
          </a>
        ))}
      />
    );
    const on = { a: links("a"), b: links("b") };
    const { container } = await openAt("/en/room/a", roomOf({ ms: { b: 300 }, on }, { head: head as never }));
    document.body.append(container);
    const heading = () => container.querySelector("h1");
    const linkTo = (id: string) => container.querySelector<HTMLElement>(`#to-${id}`);
    expect(document.title).toBe("Room a");

    const pressAt = async (id: string, move: () => unknown) => {
      linkTo(id)?.focus();
      await act(async () => linkTo(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
      linkTo(id)?.remove();
      await press(move);
    };
    await pressAt("b", () => client.router.push("/room/b"));
    await drawnWithin(200);
    expect([document.title, heading()?.textContent]).toEqual(["Room a", "room a"]);
    await drawnWithin(300);
    expect([document.title, heading()?.textContent, said()]).toEqual(["Room b", "room b", "Room b"]);
    expect(document.activeElement).toBe(heading());

    await press(() => client.router.back());
    await drawnWithin(50);
    expect([document.title, heading()?.textContent, said()]).toEqual(["Room b", "room b", ""]);
    await drawnWithin(300);
    expect([document.title, heading()?.textContent, said()]).toEqual(["Room a", "room a", "Room a"]);
    container.remove();
  });
});

describe("the way back between two addresses of a page that stays mounted", () => {
  const scrolled = async (room: Screen) => {
    const frame = await openAt("/en/room/a", room);
    const scroller = document.createElement("div");
    if (frame.seen.latest) frame.seen.latest.pageContentRef.current = scroller;
    scroller.scrollTop = 700;
    await pressLink("/room/b");
    await drawnWithin(300);
    expect([frame.text().slice(0, 6), scroller.scrollTop]).toEqual(["room b", 0]);
    scroller.scrollTop = 40;
    return { ...frame, scroller };
  };

  test("reads the one gone back to, and puts its scroll back in the frame that draws it", async () => {
    const { text, scroller } = await scrolled(roomOf());
    await press(() => client.router.back());
    await drawnWithin(50);
    expect([text().slice(0, 6), scroller.scrollTop]).toEqual(["room b", 40]);
    await drawnWithin(200);
    expect([text(), scroller.scrollTop]).toEqual(["room a mount 1 presses 0 draft 0", 700]);
    expect(asked).toEqual(["a", "b", "a"]);

    await go(() => window.history.forward());
    await drawnWithin(50);
    expect([text().slice(0, 6), scroller.scrollTop]).toEqual(["room a", 700]);
    await drawnWithin(250);
    expect([text().slice(0, 6), scroller.scrollTop]).toEqual(["room b", 40]);
  });

  test("takes no address the room left writes for itself meanwhile, but one of its own", async () => {
    const { text, stack } = await openAt("/en/room/a", roomOf({ ms: { a: 300 } }));
    await pressLink("/room/b");
    await drawnWithin(500);
    await press(() => client.router.back());
    await drawnWithin(100);
    for (const [written, query] of [
      ["/room/b?tab=1", ""],
      ["/room/a?tab=1", "?tab=1"],
    ]) {
      await go(() => client.router.replace(written, { shallow: true }));
      await drawnWithin(50);
      expect([text().slice(0, 6), stack(), window.location.search]).toEqual(["room b", ["/en/room/a"], query]);
    }
    await drawnWithin(500);
    expect([text().slice(0, 6), isInStep()]).toEqual(["room a", true]);
  });

  test("shows the loading view once the one before has stayed its time", async () => {
    const ms: { [id: string]: number } = {};
    const { text, scroller } = await scrolled(roomOf({ ms }, { config: { ...inPlace, previousPageStays: 500 } }));
    let top = scroller.scrollTop;
    const place = { get: () => top, set: (to: number) => (top = text() === "loading" ? 0 : to) };
    Object.defineProperty(scroller, "scrollTop", place);
    ms.a = 1000;
    await press(() => client.router.back());
    await drawnWithin(400);
    expect(text()).toStartWith("room b");
    await drawnWithin(200);
    expect([text(), scroller.scrollTop]).toEqual(["loading", 0]);
    await drawnWithin(600);
    expect([text().slice(0, 6), scroller.scrollTop]).toEqual(["room a", 700]);
  });

  test("keeps the place of a room left again while its loading view is up", async () => {
    const { text, scroller } = await scrolled(roomOf({}, { config: { ...inPlace, previousPageStays: 0 } }));
    await press(() => client.router.back());
    expect(text()).toBe("loading");
    scroller.scrollTop = 0;
    await pressLink("/room/c");
    await drawnWithin(300);
    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text().slice(0, 6), scroller.scrollTop]).toEqual(["room a", 700]);
  });

  test("shows the loading view at once where the one before is not to stay", async () => {
    const { text } = await scrolled(roomOf({}, { config: { ...inPlace, previousPageStays: 0 } }));
    await press(() => client.router.back());
    expect(text()).toBe("loading");
    await drawnWithin(200);
    expect(text()).toStartWith("room a");
  });

  test("puts it back once the room is long enough, and keeps it where the visitor moves on before that", async () => {
    const { text, scroller } = await scrolled(roomOf());
    let [top, furthest] = [scroller.scrollTop, 300];
    Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (to) => (top = Math.min(to, furthest)) });
    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text().slice(0, 6), top]).toEqual(["room a", 300]);
    await pressLink("/room/c");
    await drawnWithin(300);
    await press(() => client.router.back());
    await drawnWithin(300);
    expect([text().slice(0, 6), top]).toEqual(["room a", 300]);
    furthest = 2000;
    document.body.appendChild(document.createElement("i")).remove();
    await drawnWithin(25);
    expect(top).toBe(700);
  });

  test("two Backs in a row end on the first, where it was left", async () => {
    const { text, scroller, stack } = await scrolled(roomOf());
    await pressLink("/room/c");
    await drawnWithin(300);
    await press(() => client.router.back());
    await drawnWithin(50);
    await press(() => client.router.back());
    expect([text().slice(0, 6), scroller.scrollTop]).toEqual(["room c", 0]);
    await drawnWithin(400);
    expect([text().slice(0, 6), scroller.scrollTop, stack()]).toEqual(["room a", 700, ["/en/room/a"]]);
  });
});

describe("how long the address before stays, where the page stays mounted", () => {
  const slowly = async (previousPageStays?: PageConfig["previousPageStays"]) => {
    const frame = await openAt(
      "/en/room/a",
      roomOf({ ms: { b: 3000 } }, { config: { ...inPlace, previousPageStays } }),
    );
    await pressLink("/room/b");
    return frame;
  };

  test("is the time `previousPageStays` gives, after which the loading view comes in its place", async () => {
    const { text, seen } = await slowly(500);
    await drawnWithin(400);
    expect(text()).toStartWith("room a");
    await drawnWithin(200);
    expect([text(), seen.latest?.location.pathname]).toEqual(["loading", "/en/room/b"]);
    await drawnWithin(2600);
    expect([text().slice(0, 6), asked, isInStep()]).toEqual(["room b", ["a", "b"], true]);
  });

  test("is until the next is drawn with `untilDrawn`, which keeps the instance through a slow answer", async () => {
    const { text, click } = await slowly("untilDrawn");
    await click("h1");
    await drawnWithin(2900);
    expect(text()).toBe("room a mount 1 presses 1 draft 0");
    await drawnWithin(300);
    expect(text()).toBe("room b mount 1 presses 1 draft 0");
  });
});

describe("what stays around a page that stays mounted", () => {
  test("a layout over it shows what it read for the new address, and its own again where that failed", async () => {
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    let reads = 0;
    const layout = async () => {
      reads += 1;
      await wait(20);
      if (reads === 3) throw new Error("the list is down");
      return `list ${reads} `;
    };
    const { text, isErrorShown } = await openAt("/en/room/a", roomOf({}, { layout }));
    await pressLink("/room/b");
    await drawnWithin(300);
    expect(text()).toBe("list 2 room b mount 1 presses 0 draft 0");
    await pressLink("/room/c");
    await drawnWithin(300);
    expect([text(), isErrorShown()]).toEqual(["list 2 room c mount 1 presses 0 draft 0", false]);
    logged.mockRestore();
  });

  describe("a layout over it that reads a query", () => {
    let shells = 0;
    const Shell = ({ pane, children }: { pane: string | null; children: ReactNode }) => {
      const [shell] = useState(() => (shells += 1));
      return (
        <section>
          {`shell ${shell} pane ${pane} `}
          {children}
        </section>
      );
    };
    const openUnder = (ms: { [pane: string]: number }, room: Parameters<typeof roomOf>[0] = {}, isOfRoom = false) => {
      shells = 0;
      const layout = client.layout();
      const mod = ((isOfRoom ? layout.param("id", String) : layout) as typeof layout)
        .search("pane", String)
        .render(async ({ children, pane }) => {
          await wait(ms[pane ?? ""] ?? 20);
          return <Shell pane={pane ?? null}>{children}</Shell>;
        })
        .toRouteModule();
      const shell = { kind: "layout", isAsync: true, paramNames: ["lang"], render: mod.default };
      return openAt("/en/room/a", roomOf(room, { layouts: [shell] }));
    };
    const seenWithin = async (text: () => string | null | undefined, ms: number) => {
      const seen = [text()];
      for (let waited = 0; waited < ms; waited += 5) {
        await drawnWithin(5);
        if (seen.at(-1) !== text()) seen.push(text());
      }
      return seen;
    };

    const [roomA, roomB] = ["room a mount 1 presses 0 draft 0", "room b mount 1 presses 0 draft 0"];
    test("stays by a `push` that writes it while the room is on its way, and turns with the room", async () => {
      const { text } = await openUnder({ one: 400 });
      await pressLink("/room/b");
      await drawnWithin(50);
      await pressLink("/room/b?pane=one");
      expect(await seenWithin(text, 800)).toEqual([`shell 1 pane null ${roomA}`, `shell 1 pane one ${roomB}`]);
    });

    test.each<[string, boolean]>([
      ["the query alone", false],
      ["the room as well", true],
    ])("stays by a `replace` that writes it meanwhile, where it reads %s", async (_name, isOfRoom) => {
      const { text } = await openUnder({ one: 400 }, {}, isOfRoom);
      await pressLink("/room/b");
      await drawnWithin(50);
      await press(() => client.router.replace("/room/b?pane=one", { shallow: true }));
      expect(await seenWithin(text, 800)).toEqual([
        `shell 1 pane null ${roomA}`,
        `shell 1 pane null ${roomB}`,
        `shell 1 pane one ${roomB}`,
      ]);
    });

    test("stays through a room that has taken longer than the one before it may stay", async () => {
      const { text } = await openUnder({ one: 6000 }, { ms: { b: 5000 } });
      await pressLink("/room/b?pane=one");
      const seen = await seenWithin(text, 8000);
      expect(seen).toEqual([
        `shell 1 pane null ${roomA}`,
        "shell 1 pane null loading",
        "shell 1 pane null room b mount 2 presses 0 draft 0",
        "shell 1 pane one room b mount 2 presses 0 draft 0",
      ]);
    });
  });

  test("a refresh of the room on screen takes nothing from the one on its way", async () => {
    const { text } = await openAt("/en/room/a", roomOf({ ms: { b: 300 } }));
    await pressLink("/room/b");
    await drawnWithin(100);
    await go(() => client.router.refresh());
    await drawnWithin(400);
    expect([text(), asked]).toEqual(["room b mount 1 presses 0 draft 0", ["a", "b", "a"]]);
  });

  test("a refresh of the room moved to reads that one", async () => {
    const { text } = await openAt("/en/room/a", roomOf());
    await pressLink("/room/b");
    await drawnWithin(300);
    await go(() => client.router.refresh());
    await drawnWithin(300);
    expect([text(), asked]).toEqual(["room b mount 1 presses 0 draft 0", ["a", "b", "b"]]);
  });
});

describe("a page that slides in on a narrow window and turns in place on a wide one", () => {
  const config: PageConfig = { transition: { base: "stack", lg: "none" }, remount: false };
  const { happyDOM } = window as unknown as { happyDOM: { setWindowSize: (size: { width: number }) => void } };
  afterEach(() => act(async () => happyDOM.setWindowSize({ width: 1024 })));

  test("stays mounted where it turns in place, and is mounted anew where it slides", async () => {
    const { text, turnTo, click, stack } = await openAt("/en/room/a", roomOf({}, { config }));
    await click("h1");
    await pressLink("/room/b");
    await drawnWithin(300);
    expect(text()).toBe("room b mount 1 presses 1 draft 0");

    turnTo(400);
    await pressLink("/room/c");
    await drawnWithin(1000);
    expect(text()).toBe("room c mount 2 presses 0 draft 0");
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([text(), stack()]).toEqual(["room b mount 1 presses 1 draft 0", ["/en/room/a", "/en/room/b"]]);
  });

  test("on a narrow window, two entries back at once is mounted anew as well", async () => {
    const { text, turnTo } = await openAt("/en/room/a", roomOf({}, { config }));
    await pressLink("/room/b");
    await drawnWithin(300);
    await pressLink("/room/c");
    await drawnWithin(300);
    turnTo(400);
    await drawnWithin(300);
    await go(() => window.history.go(-2));
    expect(text()).toBe("loading");
    await drawnWithin(300);
    expect([text().slice(0, 6), text().includes("mount 1"), isInStep()]).toEqual(["room a", false, true]);
  });

  test("as the window turns narrow a `replace` goes on in place, and a Back slides to the room before, mounted anew", async () => {
    const { text, turnTo, click, stack, seen } = await openAt("/en/room/a", roomOf({}, { config }));
    await click("h1");
    await pressLink("/room/b");
    await drawnWithin(300);
    turnTo(400);
    const phases = new Set<string | undefined>();
    const rests = async () => {
      for (let waited = 0; waited < 300; waited += 25) {
        await drawnWithin(25);
        phases.add(seen.latest?.phase);
      }
    };
    await go(() => client.router.replace("/room/c"));
    await rests();
    expect([text(), stack()]).toEqual(["room c mount 1 presses 1 draft 0", ["/en/room/a", "/en/room/c"]]);
    expect([isInStep(), phases.has("transitioning")]).toEqual([true, false]);
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([text(), stack(), isInStep()]).toEqual(["room a mount 2 presses 0 draft 0", ["/en/room/a"], true]);
  });
});
