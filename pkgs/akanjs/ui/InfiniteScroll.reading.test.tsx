import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import {
  act,
  Activity,
  type CSSProperties,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { DrawnBoxes, DrawnObserver } from "./drawnBoxes.fixture";
import { InfiniteScroll } from "./InfiniteScroll";
import { type ListScroll, listScrollContext } from "./listScroll";

interface Row {
  id: number;
  high: number;
}

let reachTop: () => void = () => undefined;
class TopObserver {
  constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
    reachTop = () => seen([{ isIntersecting: true }]);
  }
  observe = () => undefined;
  unobserve = () => undefined;
  disconnect = () => undefined;
}

const highOf = (id: number) => 40 + (Math.abs(id) % 3) * 20;
const rowsFrom = (first: number, last: number): Row[] =>
  Array.from({ length: last - first + 1 }, (_, idx) => ({ id: first + idx, high: highOf(first + idx) }));
const heightOf = (rows: Row[]) => rows.reduce((sum, { high }) => sum + high, 0);

interface ListState {
  rows: Row[];
  hasMore: boolean;
  isLeft: boolean;
}
type Draw = (rows: Row[]) => ReactNode;
const drawRow = ({ id, high }: Row) => (
  <p key={id} data-high={high}>
    m{id}
  </p>
);
const drawRows: Draw = (rows) => rows.map(drawRow);

let change: (next: Partial<ListState> | ((state: ListState) => Partial<ListState>)) => void;
let scroll: ListScroll | null = null;
let answer: PromiseWithResolvers<void>;
let root: Root | null = null;
const originals = {
  IntersectionObserver: globalThis.IntersectionObserver,
  frame: globalThis.requestAnimationFrame,
  cancel: globalThis.cancelAnimationFrame,
};

const Look = () => {
  scroll = useContext(listScrollContext);
  return null;
};

interface ListProps {
  draw: Draw;
  first: Row[];
  style: CSSProperties | null;
  reverse: boolean;
  above: number;
  /** An app that puts its reader back by itself. */
  isOwn: boolean;
}
const List = ({ draw, first, style, reverse, above, isOwn }: ListProps) => {
  const [state, setState] = useState<ListState>({ rows: first, hasMore: true, isLeft: false });
  const own = useRef<HTMLDivElement>(null);
  const before = useRef(0);
  change = (next) => setState((now) => ({ ...now, ...(typeof next === "function" ? next(now) : next) }));
  useLayoutEffect(() => {
    if (!own.current || !isOwn) return;
    if (before.current) own.current.scrollTop += own.current.scrollHeight - before.current;
    before.current = own.current.scrollHeight;
  }, [state.rows]);
  return (
    <Activity mode={state.isLeft ? "hidden" : "visible"}>
      <div ref={own} id="box" style={style ?? {}} {...(style && { "data-high": 400 })}>
        {above ? <header data-high={above}>about</header> : null}
        <InfiniteScroll
          reverse={reverse}
          hasMore={state.hasMore}
          loading={<i data-high={40}>loading</i>}
          onLoadMore={() => answer.promise}
        >
          <Look />
          {draw(state.rows)}
        </InfiniteScroll>
      </div>
    </Activity>
  );
};

const scrolls: CSSProperties = { overflowY: "auto" };
const open = async ({
  draw = drawRows,
  first = rowsFrom(0, 29),
  style = scrolls as CSSProperties | null,
  reverse = true,
  above = 0,
  isOwn = false,
} = {}) => {
  answer = Promise.withResolvers();
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root?.render(<List {...{ draw, first, style, reverse, above, isOwn }} />));
  const box = () => document.getElementById("box") as HTMLElement;
  const scroller = () => (style ? box() : document.documentElement);
  return { box, scroller };
};
const frame = () => act(async () => DrawnBoxes.runFrame());
/** Where the row that says this begins on screen. */
const at = (text: string) => {
  const row = [...document.querySelectorAll("p")].findLast((el) => el.textContent === text);
  return row ? DrawnBoxes.topOn(row) : null;
};
/** The list asks for earlier rows, and its spinner is drawn. */
const load = async () => {
  await act(async () => reachTop());
  await frame();
};
const older = (count = 10) => rowsFrom(-count, -1);
const come = (rows = older(), more: Partial<ListState> = {}) =>
  act(async () => change((state) => ({ rows: [...rows, ...state.rows], ...more })));
const end = async () => {
  await act(async () => answer.resolve());
  await frame();
};

beforeEach(() => {
  DrawnBoxes.install();
  globalThis.IntersectionObserver = TopObserver as unknown as typeof IntersectionObserver;
  document.head.innerHTML = "<style>.hidden { display: none }</style>";
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  expect(DrawnBoxes.waiting).toBe(0);
  globalThis.IntersectionObserver = originals.IntersectionObserver;
  globalThis.requestAnimationFrame = originals.frame;
  globalThis.cancelAnimationFrame = originals.cancel;
});

describe("the text of a reader while earlier rows are loaded above it", () => {
  test("stays, with the spinner above it gone", async () => {
    await open();
    await load();
    expect(at("m0")).toBe(40);
    await come();
    expect(at("m0")).toBe(40);
    await end();
    expect(at("m0")).toBe(40);
    expect(document.querySelector("i")).toBeNull();
  });

  test("moves by what they scroll in the meantime, and by nothing else", async () => {
    const { scroller } = await open();
    await load();
    scroller().scrollTop = 300;
    await frame();
    const before = at("m6");
    scroller().scrollTop += 25;
    await come();
    expect(at("m6")).toBe((before ?? 0) - 25);
    scroller().scrollTop += 25;
    await end();
    expect(at("m6")).toBe((before ?? 0) - 50);
  });

  test("is the newest one for somebody who went to the end, in an earlier frame or in the same one", async () => {
    for (const isSameFrame of [false, true]) {
      const { scroller } = await open();
      await load();
      scroller().scrollTop = 99_999;
      const before = at("m29");
      if (!isSameFrame) await frame();
      await come();
      await end();
      expect(at("m29")).toBe(before);
      await act(async () => root?.unmount());
      document.body.replaceChildren();
    }
  });

  test("is where they went as the rows were there", async () => {
    const { scroller } = await open();
    await load();
    await come();
    scroller().scrollTop = 120;
    const before = at("m-8");
    await end();
    expect(at("m-8")).toBe(before);
  });

  test("does not move for new rows at the end", async () => {
    const { scroller } = await open();
    await load();
    scroller().scrollTop = 200;
    await frame();
    const before = at("m5");
    await act(async () => change(({ rows }) => ({ rows: [...rows, ...rowsFrom(30, 32)] })));
    await frame();
    expect(at("m5")).toBe(before);
    await act(async () => change(({ rows }) => ({ rows: [...older(), ...rows, ...rowsFrom(33, 34)] })));
    await end();
    expect(at("m5")).toBe(before);
  });

  test("does not move for the spinner once they are past the top, nor for the last rows, which take the sentinel away", async () => {
    const { scroller } = await open({ above: 100 });
    scroller().scrollTop = 60;
    const before = at("m0");
    await load();
    expect(at("m0")).toBe(before);
    await come(older(), { hasMore: false });
    await end();
    expect(at("m0")).toBe(before);
  });

  test("stays in a box that had room for all its rows till then", async () => {
    const { box } = await open({ first: rowsFrom(0, 5) });
    await load();
    const before = at("m2");
    await come();
    expect(at("m2")).toBe(before);
    await end();
    expect(at("m2")).toBe(before);
    expect(box().scrollTop).toBe(heightOf(older()) - 40);
    expect(document.documentElement.scrollTop).toBe(0);
  });

  test("stays where the page itself scrolls", async () => {
    const { scroller } = await open({ style: null, above: 100 });
    await load();
    scroller().scrollTop = 250;
    await frame();
    const before = at("m3");
    await come();
    await end();
    expect(at("m3")).toBe(before);
  });

  test("stays where nothing of the list is in sight: above it, and below it", async () => {
    for (const { above, top, moves } of [
      { above: 900, top: 100, moves: 0 },
      { above: 0, top: 99_999, moves: heightOf(older()) + highOf(30) - 40 },
    ]) {
      const { scroller } = await open({
        above,
        draw: (rows) => [
          ...(drawRows(rows) as []),
          <p key="about" data-high={above ? 1 : 900}>
            about
          </p>,
        ],
      });
      await load();
      scroller().scrollTop = top;
      const before = scroller().scrollTop;
      await frame();
      await act(async () => change(({ rows }) => ({ rows: [...older(), ...rows, ...rowsFrom(30, 30)] })));
      await end();
      expect(scroller().scrollTop - before).toBe(moves);
      await act(async () => root?.unmount());
      document.body.replaceChildren();
    }
  });

  test("stays where the one message in sight is still being written", async () => {
    const answerOf = (id: number, text: string) => (
      <p key={id} data-high={2_000}>
        {text}
      </p>
    );
    let text = "so";
    const { scroller } = await open({
      draw: (rows) => rows.map((row) => (row.id === 29 ? answerOf(29, text) : drawRow(row))),
    });
    await load();
    scroller().scrollTop = 2_500;
    await frame();
    const before = at("so");
    text = "so far";
    await come();
    await end();
    expect(at("so far")).toBe(before);
  });

  test("stays where rows are keyed by their index and hand on what they say", async () => {
    const { scroller } = await open({
      draw: (rows) =>
        rows.map(({ id, high }, idx) => (
          <div key={idx}>
            <b data-high={10}>{id % 2 ? "ann" : "ben"}</b>
            <p data-high={high}>m{id}</p>
          </div>
        )),
    });
    await load();
    scroller().scrollTop = 330;
    await frame();
    const before = at("m7");
    await come(older(7));
    await act(async () => change(({ rows }) => ({ rows: [...rows, ...rowsFrom(30, 30)] })));
    await end();
    expect(at("m7")).toBe(before);
  });

  const inDays = (isSticky: boolean): Draw => {
    const style: CSSProperties = isSticky ? { position: "sticky", top: 0 } : {};
    const dayOf = ({ id }: Row) => Math.floor(id / 20);
    return (rows) =>
      [...Map.groupBy(rows, dayOf)].map(([day, those]) => (
        <section key={day}>
          <h4 style={style} data-high={30}>
            day {day}
          </h4>
          {those.map(drawRow)}
        </section>
      ));
  };
  test.each([{ isSticky: true }, { isSticky: false }])(
    "stays as earlier rows come in under the same heading, sticky: $isSticky",
    async ({ isSticky }) => {
      for (const top of [0, 200]) {
        const { scroller } = await open({ first: rowsFrom(10, 39), draw: inDays(isSticky) });
        await load();
        scroller().scrollTop = top;
        await frame();
        const before = at("m14");
        await come(rowsFrom(-10, 9));
        await end();
        expect(at("m14")).toBe(before);
        await act(async () => root?.unmount());
        document.body.replaceChildren();
      }
    },
  );

  test("stays where the rows are in an element without a box", async () => {
    const { scroller } = await open({ draw: (rows) => <div style={{ display: "contents" }}>{drawRows(rows)}</div> });
    await load();
    scroller().scrollTop = 200;
    await frame();
    const before = at("m5");
    await come(older(), { hasMore: false });
    await end();
    expect(at("m5")).toBe(before);
  });

  test("stays as a picture above it is drawn late, and as a row above it is removed", async () => {
    const { scroller } = await open();
    await load();
    scroller().scrollTop = 300;
    await frame();
    const before = at("m8");
    const picture = document.querySelectorAll("p")[1];
    picture.dataset.high = "240";
    await frame();
    expect(at("m8")).toBe(before);
    await act(async () => change(({ rows }) => ({ rows: rows.filter(({ id }) => id !== 3) })));
    expect(at("m8")).toBe(before);
    await come();
    await end();
    expect(at("m8")).toBe(before);
  });

  test("stays as the row they read first is removed", async () => {
    const { scroller } = await open();
    await load();
    scroller().scrollTop = 900;
    await frame();
    const before = at("m18");
    await act(async () => change(({ rows }) => ({ rows: rows.filter(({ id }) => id !== 14) })));
    expect(at("m18")).toBe(before);
    await end();
  });

  test("stays where a row in sight says something else as the others come", async () => {
    const { scroller } = await open();
    await load();
    scroller().scrollTop = 300;
    await frame();
    const before = at("m8");
    await act(async () =>
      change(({ rows }) => ({ rows: [...older(), ...rows.map((row) => (row.id === 6 ? { id: 60, high: 90 } : row))] })),
    );
    await end();
    expect(at("m8")).toBe(before);
  });

  test("is left to an app that puts its reader back by itself", async () => {
    const { scroller } = await open({ isOwn: true });
    await load();
    scroller().scrollTop = 300;
    await frame();
    const before = at("m8") ?? 0;
    await come();
    await end();
    //? It took the spinner for one more row.
    expect(at("m8")).toBe(before - 40);
  });

  /** Draws the fourteen rows around what is in sight, as a list does that holds many of them. */
  const Few = ({ rows, isById, isHolding }: { rows: Row[]; isById: boolean; isHolding: boolean }) => {
    const [seen, setSeen] = useState({ top: 0, first: rows[0].id });
    const top = seen.top + (isHolding ? (seen.first - rows[0].id) * 50 : 0);
    useLayoutEffect(() => {
      const box = document.getElementById("box") as HTMLElement;
      const look = () => setSeen({ top: box.scrollTop, first: rows[0].id });
      if (isHolding && top !== seen.top) box.scrollTop = top;
      box.addEventListener("scroll", look);
      return () => box.removeEventListener("scroll", look);
    }, [rows]);
    const from = Math.max(0, Math.floor(top / 50) - 2);
    const shown = rows.slice(from, from + 14);
    return (
      <div>
        <div data-high={from * 50} />
        {shown.map(({ id }, idx) => (
          <div key={isById ? id : idx}>
            <b data-high={10}>ann</b>
            <p data-high={40}>m{id}</p>
          </div>
        ))}
        <div data-high={(rows.length - from - shown.length) * 50} />
      </div>
    );
  };
  test.each([
    { isById: true, isHolding: false },
    { isById: false, isHolding: false },
    { isById: true, isHolding: true },
  ])(
    "stays in a list that draws only the rows in sight, by their id: $isById, and holds its reader itself: $isHolding",
    async ({ isById, isHolding }) => {
      for (const top of [0, 300]) {
        const { scroller } = await open({
          first: rowsFrom(0, 59),
          draw: (rows) => <Few {...{ rows, isById, isHolding }} />,
        });
        const scrolled = () => act(async () => void scroller().dispatchEvent(new Event("scroll")));
        await load();
        scroller().scrollTop = top;
        await scrolled();
        await frame();
        const before = at("m7");
        await come(older(30));
        await frame();
        await scrolled();
        expect(at("m7")).toBe(before);
        await end();
        expect(at("m7")).toBe(before);
        await act(async () => root?.unmount());
        document.body.replaceChildren();
      }
    },
  );

  test("does not run on through a list that draws only the rows in sight, as somebody drags its scroll bar", async () => {
    const { scroller } = await open({
      first: rowsFrom(0, 199),
      draw: (rows) => <Few rows={rows} isById isHolding={false} />,
    });
    await load();
    scroller().scrollTop = 3_000;
    for (let turn = 0; turn < 4; turn += 1) {
      await frame();
      await act(async () => void scroller().dispatchEvent(new Event("scroll")));
    }
    expect(scroller().scrollTop).toBe(3_000);
    await end();
  });

  test("stays with the message of which somebody opens the rest", async () => {
    const Long = () => {
      const [isOpen, setIsOpen] = useState(false);
      return (
        <div>
          <p data-high={60}>long</p>
          <button type="button" data-high={20} onClick={() => setIsOpen(true)}>
            more
          </button>
          {isOpen ? rowsFrom(50, 54).map(drawRow) : null}
        </div>
      );
    };
    const { scroller } = await open({ draw: (rows) => rows.map((row) => (row.id ? drawRow(row) : <Long key={0} />)) });
    await load();
    scroller().scrollTop = 45;
    await frame();
    const before = at("long");
    await act(async () => document.querySelector("button")?.click());
    expect(at("long")).toBe(before);
    await frame();
    await come();
    await end();
    expect(at("long")).toBe(before);
  });

  test("does not move as somebody scrolls a box inside a row", async () => {
    const { scroller } = await open({
      draw: (rows) =>
        rows.map((row) =>
          row.id === 0 ? (
            <div key={0} id="code" data-high={100} style={{ overflowY: "auto" }}>
              {drawRows(rowsFrom(100, 109))}
            </div>
          ) : (
            drawRow(row)
          ),
        ),
    });
    await load();
    scroller().scrollTop = 50;
    await frame();
    (document.getElementById("code") as HTMLElement).scrollTop = 30;
    await frame();
    expect(scroller().scrollTop).toBe(50);
    await end();
  });

  test("does not move the page behind a panel that is pinned over it and has room for all the rows", async () => {
    const { scroller } = await open({
      style: null,
      draw: (rows) => [...(drawRows(rows.slice(0, 5)) as []), <p key="page" data-high={3_000} />],
    });
    const panel = document.getElementById("box") as HTMLElement;
    panel.style.position = "fixed";
    scroller().scrollTop = 60;
    await load();
    expect(scroller().scrollTop).toBe(60);
    await come(older(2));
    await end();
    expect(scroller().scrollTop).toBe(60);
  });

  test("is not taken for moved by a dialog that grows as it opens", async () => {
    const { box, scroller } = await open();
    box().dataset.scale = "0.9";
    await load();
    scroller().scrollTop = 1_000;
    await frame();
    box().dataset.scale = "0.95";
    await frame();
    delete box().dataset.scale;
    await frame();
    expect(scroller().scrollTop).toBe(1_000);
    await end();
  });

  test("stays as the load fails, which is told in sight of somebody at the very top", async () => {
    const proc = Bun.spawn(
      [process.execPath, path.join(import.meta.dir, "InfiniteScroll.reading.failure.fixture.tsx")],
      {
        stdout: "pipe",
        stderr: "ignore",
      },
    );
    const stdout = await new Response(proc.stdout).text();
    expect(JSON.parse(stdout.trim().split("\n").at(-1) || "{}")).toEqual({
      down: { before: 90, after: 90, isTold: true, waiting: 0, scrollTop: 160 },
      atTop: { before: 290, after: 250, isTold: true, waiting: 0, scrollTop: 0 },
    });
  }, 30_000);

  test("stays for a page that is left as they load, and comes back with them", async () => {
    const { scroller, box } = await open();
    await load();
    scroller().scrollTop = 200;
    await frame();
    const before = at("m5");
    await act(async () => change({ isLeft: true }));
    expect(DrawnBoxes.waiting).toBe(0);
    expect(box().style.overflowAnchor).toBe("");
    await come();
    await act(async () => answer.resolve());
    expect(DrawnBoxes.waiting).toBe(0);
    await act(async () => change({ isLeft: false }));
    expect(at("m5")).toBe(before);
    await frame();
    expect(at("m5")).toBe(before);
    expect(scroll?.isFetching.current).toBe(false);
  });

  test("is not looked for where the list is not drawn", async () => {
    const { box, scroller } = await open({ style: null });
    await load();
    scroller().scrollTop = 200;
    await frame();
    box().style.display = "none";
    document.body.append(Object.assign(document.createElement("div"), { id: "other" }));
    (document.getElementById("other") as HTMLElement).dataset.high = "3000";
    scroller().scrollTop = 500;
    await come();
    await end();
    expect(scroller().scrollTop).toBe(500);
  });

  test("is in its place before a tab in the background is shown again, which gets no frame", async () => {
    const { scroller } = await open();
    await load();
    scroller().scrollTop = 200;
    await frame();
    const before = at("m5");
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    await come();
    await act(async () => answer.resolve());
    Reflect.deleteProperty(document, "hidden");
    expect(at("m5")).toBe(before);
    expect(scroll?.isFetching.current).toBe(false);
    expect(DrawnBoxes.waiting).toBe(0);
  });

  test("is told to be on its way until it is in its place", async () => {
    await open();
    await load();
    await come();
    await act(async () => answer.resolve());
    expect(scroll?.isFetching.current).toBe(true);
    await frame();
    expect(scroll?.isFetching.current).toBe(false);
  });

  test("is kept by nobody else meanwhile, and nothing is looked at once the load has ended", async () => {
    const { box } = await open();
    box().style.overflowAnchor = "auto";
    await load();
    expect(box().style.overflowAnchor).toBe("none");
    await come();
    await end();
    expect(box().style.overflowAnchor).toBe("auto");
    expect(DrawnBoxes.waiting).toBe(0);
    const { reads } = DrawnBoxes;
    await act(async () => change(({ rows }) => ({ rows: [...rows, ...rowsFrom(30, 31)] })));
    await frame();
    expect(DrawnBoxes.reads).toBe(reads);
    box().dispatchEvent(new Event("scroll"));
    expect(box().style.overflowAnchor).toBe("auto");
  });

  test("costs a list that loads downward nothing", async () => {
    await open({ reverse: false });
    const { reads, styleReads } = DrawnBoxes;
    await act(async () => reachTop());
    expect(DrawnBoxes.waiting).toBe(0);
    await act(async () => change(({ rows }) => ({ rows: [...rows, ...rowsFrom(30, 39)] })));
    await end();
    expect(DrawnBoxes.reads).toBe(reads);
    expect(DrawnBoxes.styleReads).toBeLessThanOrEqual(styleReads + 2 * 50);
    expect(scroll?.isFetching.current).toBe(false);
  });
});

describe("a list of which a component inside draws the rows, as `Load.Units` does", () => {
  let setOwn: (next: (rows: Row[]) => Row[]) => void = () => undefined;
  const OwnRows = ({ draw }: { draw: Draw }) => {
    const [rows, setRows] = useState(rowsFrom(0, 1));
    setOwn = setRows;
    return draw(rows);
  };
  /** Opens it with two rows, of which each load brings two earlier ones, up to forty. */
  const openOwn = async (high: number, { draw = drawRows, reverse = true } = {}) => {
    globalThis.IntersectionObserver = DrawnObserver as unknown as typeof IntersectionObserver;
    const asked: number[] = [];
    const bring = (rows: Row[]) => [...rowsFrom(rows[0].id - 2, rows[0].id - 1), ...rows];
    const Own = () => (
      <div id="box" data-high={high} style={scrolls}>
        <InfiniteScroll
          reverse={reverse}
          hasMore
          loading={<i data-high={40}>loading</i>}
          onLoadMore={async () => {
            await answer.promise;
            asked.push(asked.length);
            if (asked.length < 20) setOwn(bring);
          }}
        >
          <OwnRows draw={draw} />
        </InfiniteScroll>
      </div>
    );
    answer = Promise.withResolvers();
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root?.render(<Own />));
    await frame();
    return { asked, box: document.getElementById("box") as HTMLElement };
  };
  const settle = async () => {
    for (let turn = 0; turn < 60; turn += 1) await frame();
  };

  test("loads upward until its rows do not fit, and then holds them", async () => {
    const { asked, box } = await openOwn(400);
    answer.resolve();
    await settle();
    expect(box.scrollHeight).toBeGreaterThan(400);
    expect(box.scrollHeight).toBeLessThan(400 + 2 * 80);
    expect(at("m1")).toBe(400 - highOf(1));
    const { length } = asked;
    await settle();
    expect(asked).toHaveLength(length);
  });

  test("stops once its box is full, though a page takes no more room than the spinner", async () => {
    const { asked, box } = await openOwn(400, { draw: (rows) => drawRows(rows.map((row) => ({ ...row, high: 20 }))) });
    for (let turn = 0; turn < 20; turn += 1) {
      const { resolve } = answer;
      answer = Promise.withResolvers();
      await frame();
      resolve();
      await frame();
      await frame();
    }
    expect(box.scrollHeight).toBe(440);
    expect(asked).toHaveLength(10);
  });

  const hideEarlier: Draw = (rows) =>
    rows.map(({ id, high }) => (
      <p key={id} className={id < 0 ? "hidden" : ""} data-high={high}>
        m{id}
      </p>
    ));
  test.each([{ reverse: true }, { reverse: false }])(
    "asks once where the app hides every row that came, and not for all there are, reverse: $reverse",
    async ({ reverse }) => {
      const { asked } = await openOwn(400, { draw: hideEarlier, reverse });
      answer.resolve();
      await settle();
      expect(document.querySelectorAll("p")).toHaveLength(4);
      expect(asked).toHaveLength(1);
    },
  );

  test("goes on where new rows stand beside the others and add no height, as in a grid", async () => {
    const inLine: Draw = (rows) => rows.map(({ id }) => <p key={id} data-high={id % 4 ? 0 : 80} />);
    const { asked } = await openOwn(400, { draw: inLine });
    answer.resolve();
    await settle();
    expect(document.getElementById("box")?.scrollHeight).toBeGreaterThan(400);
    expect(asked.length).toBeGreaterThan(8);
  });

  test("goes on for somebody who is back at the top before the next frame after a page came in", async () => {
    const { asked, box } = await openOwn(400);
    answer.resolve();
    await settle();
    answer = Promise.withResolvers();
    box.scrollTop = 0;
    await frame();
    await frame();
    const { length } = asked;
    await act(async () => answer.resolve());
    expect(asked).toHaveLength(length + 1);
    expect(box.scrollTop).toBeGreaterThan(0);
    answer = Promise.withResolvers();
    box.scrollTop = 0;
    await frame();
    await frame();
    await act(async () => answer.resolve());
    expect(asked).toHaveLength(length + 2);
    await settle();
    expect(asked).toHaveLength(length + 2);
  });
});
