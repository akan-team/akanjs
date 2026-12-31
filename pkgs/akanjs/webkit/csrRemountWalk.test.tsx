import "../test/registerDom";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { VisitorMove } from "../client/visitorMove";
import {
  failRead,
  holdRead,
  lab,
  listOf,
  rowsOf,
  setUpKeptUnits,
  startAnew,
  tooSlow,
} from "../ui/Load/keptUnits.fixture";
import { l } from "../ui/testHelpers.fixture";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { CsrHead } from "./CsrHead";
import { WalkHistory } from "./walkHistory.fixture";

setUpKeptUnits();
let { client, close, drawnWithin, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, close, drawnWithin, mountFrame } = frame);
});
const quiet = [spyOn(Logger, "error"), spyOn(Logger, "warn"), spyOn(Logger, "info"), spyOn(console, "error")];
let CSR: typeof import("../ui/System/CSR").CSR;
let Layout: typeof import("../ui/Layout").Layout;
let Stream: typeof import("../ui/Load/Stream").default;
let history: WalkHistory;
beforeAll(async () => {
  for (const spy of quiet) spy.mockImplementation(() => undefined);
  await loadFrame();
  const sent = { jwt: null as string | null };
  const fetch = { instance: sent, setJwt: (jwt: string | null) => void (sent.jwt = jwt), setOrigin: () => undefined };
  client.registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch } as never);
  //? happy-dom rejects the animation a slide cancels, so the spring alone moves the pages.
  Object.defineProperty(document.documentElement, "animate", { value: undefined, configurable: true });
  ({ CSR } = await import("../ui/System/CSR"));
  ({ Layout } = await import("../ui/Layout"));
  ({ default: Stream } = await import("../ui/Load/Stream"));
  history = new WalkHistory();
});
afterAll(() => {
  history.restore();
  for (const spy of quiet) spy.mockRestore();
});

//? A timer at the end of time would have the clock run up to it as a walk is closed.
const never = Number.POSITIVE_INFINITY;
const wait = (ms: number) => new Promise<void>((resolve) => (ms === never ? undefined : setTimeout(resolve, ms)));
/** Mulberry32: the same seed plays the same moves. */
const dice = (seed: number) => {
  let at = seed;
  return <Item,>(...items: Item[]) => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * items.length)] as Item;
  };
};
type Dice = ReturnType<typeof dice>;
const { happyDOM } = window as unknown as { happyDOM: { setWindowSize: (size: { width: number }) => void } };
const jwtOf = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;

const projectOf: { [id: string]: "p1" | "p2" | "p3" } = { a: "p1", b: "p2", c: "p3" };
const staysOf = { inShort: 100, never: 0, long: undefined, untilDrawn: "untilDrawn" } as const;
const transitions: PageConfig["transition"][] = ["none", "none", { base: "stack", lg: "none" }];

let mounted = 0;
/** How many reads of each room are still out. */
let isOut: { [id: string]: number } = {};
/** The rooms that were drawn in front since the last look. */
const stood = new Set<string>();
/** Of the one list every room shows, which the server writes before each read; `null` where each has its own. */
let written: number | null = null;
/** When each of those was: of two reads within one tick the list goes on with the first. */
let writtenAt: number[] = [];
/** The layout that keeps where the one list stands in it, beside the rooms, and none in a room. */
let beside: object | null = null;
/** How often a room writes its own address, by a timer that ends with it. */
let writesMs: number | null = null;
interface RoomRead {
  id: string;
  told: string | undefined;
  asker: string;
  written: number | null;
  list: ReactNode;
}
const readOf = (id: string, told?: string): RoomRead => {
  if (written !== null) {
    lab.db.p1 = rowsOf(`${(written += 1)}`);
    writtenAt[written] = Date.now();
  }
  const project = written === null ? projectOf[id] : "p1";
  const list = project && !beside ? listOf(id, project) : null;
  return { id, told, written, asker: client.getAuthToken() ?? "", list };
};
const Room = ({ id, told, asker, written, list }: RoomRead) => {
  const [mount] = useState(() => (mounted += 1));
  const { pathname } = client.usePathCtx().location;
  const { activity } = client.usePageActivityState();
  useLayoutEffect(() => {
    if (activity === "current") stood.add(id);
  }, [id, activity]);
  useEffect(() => {
    if (!writesMs || activity !== "current") return;
    let written = 0;
    const write = () => void client.router.replace(`/room/${id}?n=${(written += 1)}`, { shallow: true });
    const timer = setInterval(write, writesMs);
    return () => clearInterval(timer);
  }, [id, activity]);
  //? Read once more for the same room, a list goes on with what it has, and one behind with the rows of the one in front.
  const asOf = { id, written: activity === "current" ? written : null };
  const first = useRef(asOf);
  if (first.current.id !== id) first.current = asOf;
  const read = { "data-told": told, "data-asker": asker, "data-written": first.current.written };
  return (
    <main data-id={id} data-at={pathname} data-mount={mount} {...read}>
      {list}
    </main>
  );
};

const drawAtOnce = ({ params }: { params: { id: string } }) => <Room {...readOf(params.id)} />;
/** A layout that keeps, which reads nothing of the address. */
const shell = {
  ...{ kind: "layout", keep: true, paramNames: [], isDrawn: true },
  render: ({ children }: { children: ReactNode }) => <section>{children}</section>,
};
const Beside = ({ list, words }: { list: ReactNode; words: Promise<string> }) => {
  const [mount] = useState(() => (mounted += 1));
  return (
    <aside data-mount={mount}>
      {list}
      <Stream of={words} fallback={<b>reading</b>} error={<b>failed</b>}>
        {(shown) => <q>{shown}</q>}
      </Stream>
    </aside>
  );
};
/** A layout that keeps, whose list and words are read once for all rooms and again as the app is refreshed. */
const besideOf = (pick: Dice) => ({
  ...{ kind: "layout", keep: true, paramNames: [], isAsync: true },
  render: async ({ children }: { children: ReactNode }) => {
    const list = listOf("beside", "p1", { limit: 1 });
    const isDown = pick(false, false, true);
    const words = wait(pick(0, 60, 400)).then(() => (isDown ? Promise.reject(tooSlow()) : "words"));
    words.catch(() => undefined);
    await wait(pick(0, 5, 40));
    return (
      <section>
        <Beside list={list} words={words} />
        {children}
      </section>
    );
  },
});
/** What `Layout.BottomTab` is drawn in: every page under it is then told to be kept. */
const barred = {
  ...{ kind: "layout", isDrawn: true },
  render: ({ children }: { children: ReactNode }) => (
    <>
      <Layout.BottomTab tabs={[{ name: "Home", href: "/home" }]} />
      {children}
    </>
  ),
};
/** Rooms whose layout names them, each of which answers when and how the dice say. */
const roomOf = (pick: Dice, config: PageConfig): Screen => {
  const header = (id: string, children: ReactNode) => <section data-header={id}>{children}</section>;
  const headerMs = pick(null, null, 0, 50, 300);
  const isGuarded = pick(true, false);
  const keeps = pick("nothing", "nothing", "shell", "header");
  const isSync = pick(...Array(6).keys()) === 0;
  return {
    ...{ segment: "room", param: "id", search: "tab", config },
    loading: () => <em>loading</em>,
    head: ({ id }: { id: string }) => <title>{id}</title>,
    guard: isGuarded
      ? async ({ id }: { id: string }) => {
          await wait(pick(0, 0, 60, 400));
          if (id === "closed") client.router.redirect("/home");
        }
      : undefined,
    layouts: [
      ...(beside ? [beside] : keeps === "shell" ? [shell] : []),
      ...pick([], [], [barred]),
      {
        ...{ kind: "layout", paramNames: ["id"], isDrawn: true, isAsync: headerMs !== null, keep: keeps === "header" },
        render: ({ params, children }: { params: { id: string }; children: ReactNode }) =>
          headerMs === null ? header(params.id, children) : wait(headerMs).then(() => header(params.id, children)),
      },
    ],
    draw: async ({ id }: { id: string }) => {
      const read = readOf(id, client.Translator.getRenderPath());
      isOut[id] = (isOut[id] ?? 0) + 1;
      await wait(pick(0, 5, 40, 150, 600, 2500, 2500, 2500, never));
      isOut[id] -= 1;
      if (pick(...Array(12).keys()) === 0) throw new Error("the room is down");
      if (id === "moved") return client.router.redirect("/room/a") as never;
      return <Room {...read} />;
    },
    ...(isSync ? { sync: true, draw: drawAtOnce } : {}),
  };
};

const front = () => {
  const container = document.querySelector<HTMLElement>('#pageContainers [data-page-type="current"]');
  return container?.querySelector<HTMLElement>('[data-akan-kept-page="current"]') ?? container;
};
/** Under a layout that keeps and names the room, `front()` is the page in it. */
const headerOf = (page: HTMLElement | null) =>
  page?.closest<HTMLElement>("[data-header]") ?? page?.querySelector<HTMLElement>("[data-header]");
const idIn = (path: string | null | undefined) => path?.split("/").at(-1);
/** The addresses that what is on screen belongs to, by part; a loading view and a notice name none. */
const partsOnScreen = () => {
  const room = front()?.querySelector<HTMLElement>("main[data-id]");
  const lines = [...(room?.querySelectorAll("p") ?? [])].filter((line) => !line.closest("[role=alert]"));
  const rows = written === null ? lines.map(({ textContent }) => textContent?.split(" ")[0]) : [];
  return {
    page: front()?.querySelector("main:not([data-id])")?.textContent,
    header: headerOf(front())?.dataset.header,
    room: room?.dataset.id,
    path: idIn(room?.dataset.at),
    "path it was read with": idIn(room?.dataset.told),
    ...Object.fromEntries(rows.map((row, idx) => [`row ${idx}`, row])),
  };
};

/** What the layout beside the rooms shows, once it does, which no move and no refresh takes back. */
const besideOnScreen = () => {
  const aside = document.querySelector<HTMLElement>('#pageContainers [data-page-type="current"] aside');
  const words = aside?.querySelector<HTMLElement>("q");
  return {
    mount: aside?.dataset.mount,
    row: aside?.querySelector("p")?.textContent,
    words: words?.style.display === "none" ? undefined : words?.textContent,
    second: [...(aside?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === "2"),
  };
};

const walk = async (seed: number) => {
  const pick = dice(seed);
  startAnew();
  isOut = {};
  stood.clear();
  lab.db = { p1: rowsOf("a one", "a two"), p2: rowsOf("b one"), p3: rowsOf("c one", "c two", "c three") };
  beside = pick(false, false, true) ? besideOf(pick) : null;
  written = beside ? null : pick(null, null, 0);
  writtenAt = [];
  const previousPageStays = staysOf[pick("inShort", "never", "long", "untilDrawn")];
  //? The visitor is under the next address already, where `untilDrawn` has an end as well.
  const staysMs = previousPageStays === "untilDrawn" ? 2000 : (previousPageStays ?? 2000);
  const transition = pick(...transitions);
  writesMs = transition === "none" ? pick(null, null, 30, 45) : null;
  const room = roomOf(pick, { transition, previousPageStays, remount: false });
  const others: Screen[] = [
    { segment: "home", config: { transition: "none" }, layouts: pick([], [beside ?? shell]) },
    { segment: "detail", config: { transition: "stack", gesture: true } },
  ];
  document.title = process.env.AKAN_PUBLIC_APP_NAME ?? "";
  history.lagMs = pick(4, 20, 60);
  history.open("/en/room/a");
  CsrHead.begin();
  /** The addresses the stack was on since the last look, which may be more than one. */
  const passed = new Set<string>();
  const stackNow = () => seen.latest?.history.current ?? { locations: [], idx: 0 };
  const { seen, turnTo } = mountFrame("/en/room/a", [room, ...others], {
    onRecoverableError: () => undefined,
    draws: (values) => {
      passed.add(idIn(values.history.current.locations[values.history.current.idx].pathname) ?? "");
      return (
        <client.csrContext.Provider value={values}>
          <CSR.Wrapper appName="csrvaluestest" lang="en">
            {null}
          </CSR.Wrapper>
        </client.csrContext.Provider>
      );
    },
  });

  const did: string[] = [];
  const faults: string[] = [];
  let account = 0;
  const at = { entryId: "" as string | undefined, id: "", ms: 0, before: new Set<string>() };
  let shown = "";
  let titleMs = 0;
  let stands: { mount?: string; row?: string | null; words?: string | null } = {};
  const lookBeside = () => {
    const { mount, row, words } = besideOnScreen();
    if (mount !== stands.mount) stands = { mount };
    if (stands.row === "a two" && row !== stands.row && !account) faults.push(`page two beside ${at.id} became ${row}`);
    if (stands.words && !words) faults.push(`the words beside ${at.id} are gone`);
    stands = { mount, row: row ?? stands.row, words: words ?? stands.words };
  };
  /** Every part on screen is of one address: the visitor's own, or the one before while that may stay. */
  const look = () => {
    const { locations, idx } = stackNow();
    const { entryId, pathname } = locations[idx] ?? {};
    //? A room that was still loading, or that failed, has nothing to stand in for the next one with.
    const before = new Set([shown, ...stood, ...[...passed].filter((id) => id === "home" || id === "detail")]);
    if (entryId !== at.entryId) Object.assign(at, { entryId, ms: 0, before });
    passed.clear();
    stood.clear();
    at.id = idIn(pathname) ?? "";
    const parts = Object.entries(partsOnScreen()).filter(([, id]) => id);
    const ids = [...new Set(parts.map(([, id]) => id as string))];
    const says = `${parts.map(([part, id]) => `${part} ${id}`).join(", ")} under ${at.id} after ${at.ms} ms`;
    if (ids.length > 1) faults.push(says);
    const isLate = at.ms > staysMs + 50 && ids[0] !== "home";
    if (ids.length === 1 && ids[0] !== at.id && (!at.before.has(ids[0]) || isLate)) faults.push(says);
    [shown] = ids.length ? ids : [""];
    const room = front()?.querySelector<HTMLElement>("main[data-id]")?.dataset;
    const row = Number(front()?.querySelector("main[data-id] p")?.textContent);
    if (room?.written && writtenAt[row] < writtenAt[Number(room.written)])
      faults.push(`write ${row} of the list, not ${room.written}, ${says}`);
    const isTitled = room?.id === document.title || room?.told === undefined || !!front()?.querySelector("em");
    titleMs = isTitled ? 0 : titleMs + 25;
    if (titleMs > 50) faults.push(`the title of ${document.title} over ${room?.id}`);
    lookBeside();
  };
  const passes = async (ms: number) => {
    for (let waited = 0; waited < ms; waited += 25) {
      await drawnWithin(25);
      at.ms += 25;
      look();
    }
  };
  await passes(1000);

  //? The page on screen as somebody signs in stays theirs who were there before, until it is left.
  let kept: string | undefined;
  const press = (move: () => unknown) => act(async () => void VisitorMove.make(() => void move()));
  /** Whether nothing has slid yet: a Back pressed as a page slides away is that of the page leaving. */
  let isStill = transition === "none";
  let isTraversing = false;
  /** Back, and Back again before the browser may have made the first. */
  const goBack = async (times: 1 | 2) => {
    //? A `replace` begins its move a task after it was asked for.
    await passes(25);
    const { locations, idx } = stackNow();
    const pending = seen.latest?.pendingLocation;
    const to = idx - (pending ? times - 1 : times);
    const isRoom = ({ params }: { params: { [name: string]: string } }) => params.id in projectOf;
    const isAmongRooms = [...locations.slice(Math.max(to, 0), idx + 1), ...(pending ? [pending] : [])].every(isRoom);
    const isSure = isStill && !isTraversing && to >= 0 && isAmongRooms;
    const asked = locations[to]?.pathname;
    await press(() => client.router.back());
    if (times === 2) {
      await passes(pick(0, 25, 50));
      await press(() => client.router.back());
    }
    await passes(pick(200, 700));
    const now = stackNow();
    const end = now.locations[now.idx]?.pathname;
    if (isSure && (now.idx !== to || end !== asked))
      faults.push(`${times} Back from entry ${idx} led to ${now.idx} (${end}), not ${to} (${asked})`);
  };
  //? What a page asked to write as it was left still takes the entry of one in an instance of its own.
  const elsewhere = writesMs ? [] : ["/room/closed", "/home", "/detail"];
  const pathOf = () => pick("/room/a", "/room/b", "/room/c", "/room/b", "/room/moved", ...elsewhere);
  for (const deep of pick([], ["/room/b"], ["/room/b", "/room/c"])) {
    did.push(`push ${deep}`);
    await press(() => client.router.push(deep));
    await passes(pick(200, 900, 2600));
  }
  for (let turn = pick(2, 4, 7, 10); turn > 0; turn -= 1) {
    const does = pick(
      ...(["push", "push", "push", "push", "replace", "back", "back", "back", "forward", "forward"] as const),
      ...([
        "two back",
        "two on",
        "back once",
        "back once",
        "back twice",
        "back twice",
        "refresh",
        "tab",
        "write",
        "account",
        "narrow",
        "wide",
        "list down",
        "list out",
      ] as const),
      ...(beside ? (["page two", "page two", "page two", "refresh", "refresh", "refresh"] as const) : []),
    );
    const to = pathOf();
    if ((does === "push" || does === "replace") && to === "/detail") isStill = false;
    //? The list on screen shows the rows of one still on its way for a moment, on any page, as somebody signs in.
    if (does === "account" && seen.latest?.pendingLocation) continue;
    did.push(does === "push" || does === "replace" ? `${does} ${to}` : does);
    window.dispatchEvent(new Event("pointerdown"));
    const { router } = client;
    const here = `/${seen.latest?.location.pathname.split("/").slice(2).join("/")}`;
    //? A read that suspends in a call of `act` nobody awaits leaves React waiting for good.
    if (does === "narrow" || does === "wide") await act(async () => turnTo(does === "narrow" ? 400 : 1200));
    else if (does === "list down") failRead(tooSlow());
    else if (does === "list out") holdRead();
    else if (does === "back once") await goBack(1);
    else if (does === "back twice") await goBack(2);
    else if (does === "page two") await press(() => besideOnScreen().second?.click());
    else if (does === "account") {
      kept = seen.latest?.location.params.id;
      await act(async () => client.setAuth({ jwt: jwtOf(`somebody ${(account += 1)}`) }));
    } else
      await press(() => {
        if (does === "push" || does === "replace") void router[does](to);
        else if (does === "back") void router.back();
        else if (does === "forward") window.history.forward();
        else if (does === "two back") window.history.go(-2);
        else if (does === "two on") window.history.go(2);
        else if (does === "tab") void router.push(`${here}?tab=${turn}`);
        else if (does === "write") void router.replace(`${here}?tab=${turn}`, { shallow: true });
        else void router.refresh();
      });
    look();
    const restMs = pick(0, 25, 75, 200, 900, 2600);
    await passes(restMs);
    isTraversing = restMs < 200 && (isTraversing || ["back", "forward", "two back", "two on"].includes(does));
  }
  await passes(4000);

  const main = front()?.querySelector<HTMLElement>("main[data-id]");
  const isLeft = main?.dataset.id !== kept;
  //? A read that fails with a move under way waits for that move before it says so.
  const isAtRest = seen.latest?.phase === "idle";
  if (isAtRest && at.id in projectOf && !isOut[at.id] && !main && !front()?.querySelector("[role=alert]"))
    faults.push(`nothing is drawn of ${at.id}, though nothing of it is still read`);
  if (main && isLeft && main.dataset.asker !== (client.getAuthToken() ?? ""))
    faults.push(`${main.dataset.id} is ${main.dataset.asker}'s`);
  await act(async () => client.resetAuth());
  //? Given up here: a move still on its way as the frame closes is made in the next walk.
  if (seen.latest?.pendingLocation) await press(() => client.router.back());
  await close();
  return faults.length ? `${seed}: ${faults[0]} (${faults.length}) — ${did.join(", ")}` : null;
};

const first = Number(process.env.CSR_MODEL_SEED ?? 1);
const count = Number(process.env.CSR_REMOUNT_RUNS ?? 200);
test(`whatever ${count} random walks do between rooms that stay mounted, all on screen is of one address`, async () => {
  const width = window.innerWidth;
  happyDOM.setWindowSize({ width: 1200 });
  const faults: string[] = [];
  for (let seed = first; seed < first + count; seed += 1) {
    const fault = await walk(seed);
    if (fault) faults.push(fault);
  }
  happyDOM.setWindowSize({ width });
  expect(faults).toEqual([]);
}, 3_600_000);
