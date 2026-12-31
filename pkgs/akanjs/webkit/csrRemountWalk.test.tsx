import "../test/registerDom";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act, type ReactNode, useLayoutEffect, useRef, useState } from "react";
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
const quiet = [spyOn(Logger, "error"), spyOn(Logger, "warn"), spyOn(Logger, "info")];
let CSR: typeof import("../ui/System/CSR").CSR;
let Layout: typeof import("../ui/Layout").Layout;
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
  return { ...{ id, told, written, asker: client.getAuthToken() ?? "" }, list: project ? listOf(id, project) : null };
};
const Room = ({ id, told, asker, written, list }: RoomRead) => {
  const [mount] = useState(() => (mounted += 1));
  const { pathname } = client.usePathCtx().location;
  const { activity } = client.usePageActivityState();
  useLayoutEffect(() => {
    if (activity === "current") stood.add(id);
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
      ...(keeps === "shell" ? [shell] : []),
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

const walk = async (seed: number) => {
  const pick = dice(seed);
  startAnew();
  isOut = {};
  stood.clear();
  lab.db = { p1: rowsOf("a one", "a two"), p2: rowsOf("b one"), p3: rowsOf("c one", "c two", "c three") };
  written = pick(null, null, 0);
  writtenAt = [];
  const previousPageStays = staysOf[pick("inShort", "never", "long", "untilDrawn")];
  //? The visitor is under the next address already, where `untilDrawn` has an end as well.
  const staysMs = previousPageStays === "untilDrawn" ? 2000 : (previousPageStays ?? 2000);
  const transition = pick(...transitions);
  const room = roomOf(pick, { transition, previousPageStays, remount: false });
  const others: Screen[] = [
    { segment: "home", config: { transition: "none" }, layouts: pick([], [shell]) },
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
  const at = { entryId: "" as string | undefined, id: "", ms: 0, before: new Set<string>() };
  let shown = "";
  let titleMs = 0;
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
    const isLate = at.ms > staysMs + 50;
    if (ids.length === 1 && ids[0] !== at.id && (!at.before.has(ids[0]) || isLate)) faults.push(says);
    [shown] = ids.length ? ids : [""];
    const room = front()?.querySelector<HTMLElement>("main[data-id]")?.dataset;
    const row = Number(front()?.querySelector("main[data-id] p")?.textContent);
    if (room?.written && writtenAt[row] < writtenAt[Number(room.written)])
      faults.push(`write ${row} of the list, not ${room.written}, ${says}`);
    titleMs = !room || room.id === document.title || room.told === undefined ? 0 : titleMs + 25;
    if (titleMs > 50) faults.push(`the title of ${document.title} over ${room?.id}`);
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
  let account = 0;
  const press = (move: () => unknown) => act(async () => void VisitorMove.make(() => void move()));
  /** Whether nothing has slid yet: a Back pressed as a page slides away is that of the page leaving. */
  let isStill = transition === "none";
  let isTraversing = false;
  /** Back, and Back again before the browser may have made the first. */
  const backTwice = async () => {
    //? A `replace` begins its move a task after it was asked for.
    await passes(25);
    const { locations, idx } = stackNow();
    const to = idx - (seen.latest?.pendingLocation ? 1 : 2);
    const isRoom = ({ params }: { params: { [name: string]: string } }) => params.id in projectOf;
    const isSure = isStill && !isTraversing && to >= 0 && locations.slice(to, idx + 1).every(isRoom);
    await press(() => client.router.back());
    await passes(pick(0, 25, 50));
    await press(() => client.router.back());
    await passes(200);
    if (isSure && stackNow().idx !== to) faults.push(`two Backs led from entry ${idx} to ${stackNow().idx}, not ${to}`);
  };
  const pathOf = () =>
    pick("/room/a", "/room/b", "/room/c", "/room/b", "/room/closed", "/room/moved", "/home", "/detail");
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
    );
    const to = pathOf();
    if ((does === "push" || does === "replace") && to === "/detail") isStill = false;
    did.push(does === "push" || does === "replace" ? `${does} ${to}` : does);
    window.dispatchEvent(new Event("pointerdown"));
    const { router } = client;
    const here = `/${seen.latest?.location.pathname.split("/").slice(2).join("/")}`;
    if (does === "narrow" || does === "wide") turnTo(does === "narrow" ? 400 : 1200);
    else if (does === "list down") failRead(tooSlow());
    else if (does === "list out") holdRead();
    else if (does === "back twice") await backTwice();
    else if (does === "account") {
      kept = seen.latest?.location.params.id;
      act(() => client.setAuth({ jwt: jwtOf(`somebody ${(account += 1)}`) }));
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
