import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import { type Dayjs, dayjs } from "akanjs/base";
import { act, memo, type ReactNode, startTransition, Suspense, use, useEffect, useState } from "react";
import { hydrating, renderOnServer } from "../ui/hydration.fixture";
import { mount } from "../ui/testHelpers.fixture";
import { useNow } from "./useNow";

const zone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "Asia/Seoul";
});
afterEach(() => {
  process.env.TZ = zone;
  jest.useRealTimers();
  setSystemTime();
  globalThis.__AKAN_DRAWN_AT__ = undefined;
  show("visible");
});

const show = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
};

const drawn: string[] = [];
const Days = ({ now }: { now: Dayjs }) => {
  drawn.push(now.format("DD HH:mm:ss"));
  const monday = dayjs("2026-12-28T00:00");
  return (
    <ul>
      {[0, 1, 2].map((idx) => {
        const day = monday.add(idx, "day");
        return (
          <li key={idx} aria-current={day.isSame(now, "day") ? "date" : undefined}>
            {day.isSame(now, "day") ? `[${day.format("D")}]` : day.format("D")}
          </li>
        );
      })}
    </ul>
  );
};
const Calendar = ({ every }: { every?: number }) => <Days now={useNow({ every })} />;
const ByTheClock = () => <Days now={dayjs()} />;

const drawnAt = Date.parse("2026-12-28T23:59:59+09:00");
/** The page `node` is, drawn on the server at `drawnAt` and taken over by the browser at `at`. */
const visit = async (node: ReactNode, at: string) => {
  setSystemTime(new Date(drawnAt + 300));
  const html = await renderOnServer(node, { url: "http://localhost/en", drawnAt });
  globalThis.__AKAN_DRAWN_AT__ = drawnAt;
  setSystemTime(new Date(at));
  drawn.length = 0;
  const { container, errors, root } = await hydrating(html, node);
  const page = {
    html,
    errors,
    text: container.textContent,
    today: [...container.querySelectorAll("[aria-current]")].map((day) => day.textContent),
    drawn: [...drawn],
  };
  await act(async () => root.unmount());
  container.remove();
  return page;
};

describe("useNow over the server's HTML", () => {
  test.each([
    ["taken over after midnight", "2026-12-29T00:00:01+09:00", "[29]", "29 00:00:01"],
    ["kept a day by a cache", "2026-12-30T09:00:00+09:00", "[30]", "30 09:00:00"],
  ])("a page %s is drawn by its own moment first, then by the browser's clock", async (_, at, today, now) => {
    const page = await visit(<Calendar />, at);
    expect(page.html).toContain("[28]");
    expect(page.errors).toEqual([]);
    expect(page.drawn).toEqual(["28 23:59:59", now]);
    expect(page.today).toEqual([today]);

    const byTheClock = await visit(<ByTheClock />, at);
    expect(byTheClock.errors).not.toEqual([]);
  });

  test("a part that streams later is drawn by the same moment on both sides", async () => {
    const late = Bun.sleep(20);
    const Late = () => {
      use(late);
      return <Calendar />;
    };
    const page = await visit(
      <>
        <Calendar />
        <Suspense fallback="wait">
          <Late />
        </Suspense>
      </>,
      "2026-12-29T00:00:01+09:00",
    );
    expect(page.html.match(/\[28\]/g)).toHaveLength(2);
    expect(page.errors).toEqual([]);
    expect(page.today).toEqual(["[29]", "[29]"]);
  });

  /** The page `node` is, drawn at `from`, taken over by the browser at `at` and left open. */
  const opened = async (node: ReactNode, at: number, from = drawnAt) => {
    const html = await renderOnServer(node, { url: "http://localhost/en", drawnAt: from });
    globalThis.__AKAN_DRAWN_AT__ = from;
    jest.useFakeTimers({ now: new Date(at) });
    const { container, errors, root } = await hydrating(html, node);
    return {
      container,
      errors,
      textsOf: (selector: string) => [...container.querySelectorAll(selector)].map((part) => part.textContent?.trim()),
      pass: async (ms: number) => await act(async () => void jest.advanceTimersByTime(ms)),
      leave: async () => {
        await act(async () => root.unmount());
        container.remove();
      },
    };
  };
  const Time = ({ every }: { every?: number }) => <b>{useNow({ every }).format("DD HH:mm:ss")}</b>;

  interface RowsProps {
    day: string;
    rows: Promise<string>;
  }
  const Rows = ({ day, rows }: RowsProps) => (
    <label>
      {day} <input defaultValue={typeof window === "undefined" ? "rows" : use(rows)} />
    </label>
  );
  const Part = (props: RowsProps) => (
    <Suspense fallback={<label>loading</label>}>
      <Rows {...props} />
    </Suspense>
  );
  const Shop = ({ Late, rows }: { Late: (props: RowsProps) => ReactNode; rows: Promise<string> }) => {
    const day = useNow().format("DD");
    return (
      <>
        <h1>{day}</h1>
        <Late day={day} rows={rows} />
      </>
    );
  };

  test.each([
    ["each step", Part, 1],
    ["the new day alone", memo(Part), 11],
  ])("a part still loading that %s changes keeps the server's HTML, and turns with the rest", async (_, Late, left) => {
    const { promise: rows, resolve } = Promise.withResolvers<string>();
    const from = drawnAt + 1_000 - left * 1_000;
    const page = await opened(<Shop Late={Late} rows={rows} />, from + 500, from);
    const field = page.container.querySelector("input") as HTMLInputElement;
    field.value = "typed";
    await page.pass(left * 1_000 + 3_000);
    expect(page.textsOf("h1, label")).toEqual(["28", "28"]);
    await act(async () => resolve("rows"));
    expect(page.textsOf("h1, label")).toEqual(["29", "29"]);
    expect(page.container.querySelector("input")).toBe(field);
    expect(field.value).toBe("typed");
    expect(page.errors).toEqual([]);
    await page.leave();
  });

  test("a part that is still not there after five seconds holds the time back no longer", async () => {
    const { promise: rows, resolve } = Promise.withResolvers<string>();
    const page = await opened(
      <>
        <Time every={1_000} />
        <Shop Late={Part} rows={rows} />
      </>,
      drawnAt + 1_000,
    );
    await page.pass(4_900);
    expect(page.textsOf("b, h1, label")).toEqual(["28 23:59:59", "28", "28"]);
    await page.pass(100);
    expect(page.textsOf("b, h1, label")).toEqual(["29 00:00:05", "29", "loading"]);
    await page.pass(1_000);
    expect(page.textsOf("b")).toEqual(["29 00:00:06"]);
    await act(async () => resolve("rows"));
    expect(page.textsOf("h1, label")).toEqual(["29", "29"]);
    await page.leave();
  });

  const running = (upload: Promise<unknown>) => startTransition(async () => void (await upload));
  let moveTo: (page: Promise<string>) => void = () => undefined;
  const Route = () => {
    const [page, setPage] = useState<Promise<string>>();
    moveTo = (next) => startTransition(() => setPage(next));
    return <i>{page ? use(page) : "here"}</i>;
  };
  const Beginning = ({ begin }: { begin: () => void }) => {
    useEffect(begin, [begin]);
    return <Route />;
  };
  test.each([
    ["an async action", running],
    ["a page asked for", (page: Promise<string>) => moveTo(page)],
  ])("%s, begun as the page starts, holds the time of yesterday for five seconds at most", async (_, wait) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const begin = () => wait(promise);
    const at = Date.parse("2026-12-30T09:00:00+09:00");
    const page = await opened(
      <Suspense>
        <Beginning begin={begin} />
        <Time />
        <Time every={1_000} />
      </Suspense>,
      at,
    );
    await page.pass(5_000);
    expect(page.textsOf("b")).toEqual(["30 09:00:05", "30 09:00:05"]);
    for (const second of ["06", "07"]) {
      await page.pass(1_000);
      expect(page.textsOf("b")).toEqual(["30 09:00:05", `30 09:00:${second}`]);
    }
    await act(async () => resolve("there"));
    expect(page.textsOf("b")).toEqual(["30 09:00:05", "30 09:00:07"]);
    await page.leave();
  });

  test("a new day comes to what the server drew as to what was opened since, while an action runs", async () => {
    let open: () => void = () => undefined;
    const Page = () => {
      const [isOpen, setIsOpen] = useState(false);
      open = () => setIsOpen(true);
      return (
        <>
          <Time />
          {isOpen && <Time />}
        </>
      );
    };
    const page = await opened(<Page />, drawnAt + 100);
    await act(async () => open());
    const { promise, resolve } = Promise.withResolvers<void>();
    await act(async () => running(promise));
    await page.pass(900);
    expect(page.textsOf("b")).toEqual(["28 23:59:59", "29 00:00:00"]);
    await page.pass(5_000);
    expect(page.textsOf("b")).toEqual(["29 00:00:05", "29 00:00:00"]);
    await act(async () => resolve());
    await page.leave();
  });
});

describe("useNow on the screen", () => {
  const start = (at: string) => jest.useFakeTimers({ now: new Date(at) });
  const pass = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
  const Clock = ({ every, format = "HH:mm:ss" }: { every?: number; format?: string }) => {
    const [, redraw] = useState(0);
    const now = useNow({ every });
    seen.push(now);
    return <button onClick={() => redraw((count) => count + 1)}>{now.format(format)}</button>;
  };
  const seen: Dayjs[] = [];
  beforeEach(() => {
    seen.length = 0;
  });

  test("is the browser's clock from the start where no server drew the page", () => {
    start("2026-12-28T09:30:20+09:00");
    const { container, unmount } = mount(<Clock />);
    expect(seen.map((now) => now.format("HH:mm:ss"))).toEqual(["09:30:20"]);
    pass(5_000);
    act(() => container.querySelector("button")?.click());
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0] as Dayjs);
    unmount();
  });

  test("turns when a new day begins, the one of a change of the clocks included", () => {
    process.env.TZ = "America/New_York";
    start("2026-10-31T23:00:00-04:00");
    const { container, unmount } = mount(<Clock format="D" />);
    pass(3_599_000);
    expect(seen).toHaveLength(1);
    pass(1_000);
    expect(container.textContent).toBe("1");
    pass(24 * 3_600_000);
    expect(container.textContent).toBe("1");
    pass(3_600_000);
    expect(container.textContent).toBe("2");
    expect(seen).toHaveLength(3);
    unmount();
  });

  test("turns on the minute for `every: 60_000`, by one timer for all, which ends with the last of them", () => {
    start("2026-12-28T17:58:42+09:00");
    const before = jest.getTimerCount();
    const shop = mount(<Clock every={60_000} />);
    const count = mount(<Clock every={1_000} />);
    const day = mount(<Clock />);
    const texts = () => [shop, count, day].map(({ container }) => container.textContent);
    expect(jest.getTimerCount()).toBe(before + 1);
    pass(17_000);
    expect(texts()).toEqual(["17:58:42", "17:58:59", "17:58:42"]);
    pass(1_000);
    expect(texts()).toEqual(["17:59:00", "17:59:00", "17:58:42"]);
    count.unmount();
    pass(60_000);
    expect(shop.container.textContent).toBe("18:00:00");
    shop.unmount();
    expect(jest.getTimerCount()).toBe(before + 1);
    day.unmount();
    expect(jest.getTimerCount()).toBe(before);
  });

  test("stands still while the page is hidden and catches up when it is shown", () => {
    start("2026-12-28T17:58:42+09:00");
    const before = jest.getTimerCount();
    const { container, unmount } = mount(<Clock every={1_000} />);
    act(() => show("hidden"));
    expect(jest.getTimerCount()).toBe(before);
    pass(3_600_500);
    expect(container.textContent).toBe("17:58:42");
    act(() => show("visible"));
    expect(container.textContent).toBe("18:58:42");
    pass(500);
    expect(container.textContent).toBe("18:58:43");
    unmount();
    act(() => show("visible"));
    expect(jest.getTimerCount()).toBe(before);
  });

  test("follows a new `every`, and a clock that is set", () => {
    start("2026-12-28T09:00:00+09:00");
    let slow: (isSlow: boolean) => void = () => undefined;
    const Switch = () => {
      const [isSlow, setIsSlow] = useState(true);
      slow = setIsSlow;
      return <Clock every={isSlow ? undefined : 1_000} />;
    };
    const { container, unmount } = mount(<Switch />);
    pass(3_600_000);
    expect(container.textContent).toBe("09:00:00");
    act(() => slow(false));
    expect(container.textContent).toBe("10:00:00");
    act(() => slow(true));
    setSystemTime(new Date("2026-12-27T10:00:00+09:00"));
    pass(60_000);
    expect(seen.at(-1)?.format("D HH")).toBe("27 10");
    unmount();
  });

  test("shows the present time and counts on in what is opened after the machine slept", () => {
    start("2026-12-28T09:00:00+09:00");
    const day = mount(<Clock />);
    pass(5_000);
    //? A sleep: the machine's clock goes on, its timers do not.
    setSystemTime(new Date("2026-12-29T10:00:00+09:00"));
    const count = mount(<Clock every={1_000} />);
    expect(count.container.textContent).toBe("10:00:00");
    pass(3_000);
    expect(count.container.textContent).toBe("10:00:03");
    expect(day.container.textContent).toBe("10:00:00");
    count.unmount();
    day.unmount();
  });

  test("names the day in the language of the page, once that changes too", () => {
    start("2026-12-28T09:00:00+09:00");
    let speak: (language: string) => void = () => undefined;
    const Page = () => {
      const [language, setLanguage] = useState("en");
      speak = setLanguage;
      dayjs.locale(language);
      return <Clock format="dddd" />;
    };
    const { container, unmount } = mount(<Page />);
    expect(container.textContent).toBe("Monday");
    act(() => speak("ko"));
    expect(container.textContent).toBe("월요일");
    unmount();
    dayjs.locale("en");
  });

  test("counts on while an upload runs in a transition, or a page asked for is on its way", async () => {
    let leave: (page: Promise<string>) => void = () => undefined;
    const Page = ({ page }: { page?: Promise<string> }) => <i>{page ? use(page) : "here"}</i>;
    const App = () => {
      const [page, setPage] = useState<Promise<string>>();
      leave = (next) => startTransition(() => setPage(next));
      return (
        <>
          <Clock every={1_000} />
          <Suspense fallback="wait">
            <Page page={page} />
          </Suspense>
        </>
      );
    };
    const upload = (sent: Promise<string>) => startTransition(async () => void (await sent));
    for (const wait of [(next: Promise<string>) => leave(next), upload]) {
      start("2026-12-28T09:00:00+09:00");
      const { container, unmount } = mount(<App />);
      const { promise, resolve } = Promise.withResolvers<string>();
      await act(async () => wait(promise));
      for (const second of [1, 2, 3]) {
        await act(async () => void jest.advanceTimersByTime(1_000));
        expect(container.textContent).toBe(`09:00:0${second}here`);
      }
      await act(async () => resolve("there"));
      unmount();
    }
  });

  test("an `every` that is no length of time is none", () => {
    start("2026-12-28T09:00:00+09:00");
    for (const every of [0, -5, Number.NaN]) {
      const { unmount } = mount(<Clock every={every} />);
      pass(600_000);
      unmount();
    }
    expect(seen).toHaveLength(3);
  });
});
