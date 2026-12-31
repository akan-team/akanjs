import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, type ReactNode } from "react";
import { hydrating, renderOnServer } from "./hydration.fixture";
import { mount, setTestEnv } from "./testHelpers.fixture";

let Time: typeof import("./Time").Time;
let dayjs: typeof import("akanjs/base").dayjs;
let lang = "en";

beforeAll(async () => {
  setTestEnv("timetest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang, l: Object.assign((key: string) => key, { _: (key: string) => key }) }),
    fetch: { sortKeyMap: new Map() },
  });
  ({ Time } = await import("./Time"));
  ({ dayjs } = await import("akanjs/base"));
});

const own = process.env.TZ;
afterEach(() => {
  process.env.TZ = own;
  lang = "en";
});

const textOf = (node: ReactNode) => {
  const { container, unmount } = mount(node);
  const text = container.textContent;
  unmount();
  return text;
};

/** The page over the server's HTML: the text of every `<time>` it is given, and of every one written anew. */
const visit = async (html: string, node: ReactNode) => {
  const texts: string[] = [];
  const textOfTime = new Map<Element, string>();
  const note = (records: MutationRecord[]) => {
    for (const { type, addedNodes, target } of records)
      for (const node of type === "characterData" ? [target] : addedNodes) {
        const time = (node instanceof Element ? node : node.parentElement)?.closest("time");
        const text = time?.textContent;
        if (!time || !text || textOfTime.get(time) === text) continue;
        textOfTime.set(time, text);
        texts.push(text);
      }
  };
  const watcher = new MutationObserver(note);
  watcher.observe(document.body, { childList: true, characterData: true, subtree: true });
  const { container, errors, root } = await hydrating(html, node);
  note(watcher.takeRecords());
  watcher.disconnect();
  const page = { text: container.textContent, times: container.querySelectorAll("time.when").length, errors, texts };
  await act(async () => root.unmount());
  container.remove();
  return page;
};

describe("Time in the visitor's zone", () => {
  const at = new Date("2026-12-24T15:42:00Z");

  test.each([
    ["Asia/Seoul", "2026-12-25 00:42"],
    ["America/New_York", "2026-12-24 10:42"],
  ])("shows the server's text, then the one of %s, without a hydration error", async (visitor, expected) => {
    const time = <Time date={at} className="when" />;
    process.env.TZ = "Etc/UTC";
    const html = await renderOnServer(time);
    expect(html).toContain('dateTime="2026-12-24T15:42:00.000Z"');
    expect(html).toContain(">2026-12-24 15:42<");

    process.env.TZ = visitor;
    const { errors, text, times, texts } = await visit(html, time);
    expect(errors).toEqual([]);
    expect(text).toBe(expected);
    expect(times).toBe(1);
    expect(texts).toEqual(["2026-12-24 15:42", expected]);
  });

  test("tells the hour that comes twice apart", () => {
    process.env.TZ = "America/New_York";
    expect(textOf(<Time date={new Date("2026-11-01T05:30:00Z")} format="HH:mm Z" />)).toBe("01:30 -04:00");
    expect(textOf(<Time date={new Date("2026-11-01T06:30:00Z")} format="HH:mm Z" />)).toBe("01:30 -05:00");
  });

  test("shows it at once where no server drew it", () => {
    process.env.TZ = "Asia/Seoul";
    expect(textOf(<Time date={dayjs(at)} format="HH:mm" />)).toBe("00:42");
    expect(textOf(<Time date={at} timeZone={null} format="HH:mm" />)).toBe("00:42");
  });
});

describe("Time in a zone of its own", () => {
  test("is the same markup on every machine, and stays the element the server drew", async () => {
    const time = (
      <Time
        date={new Date("2026-12-24T15:42:00Z")}
        timeZone="Asia/Seoul"
        format="YYYY-MM-DD HH:mm Z"
        className="when"
      />
    );
    const pages: string[] = [];
    for (const server of ["Etc/UTC", "Asia/Seoul", "America/New_York"]) {
      process.env.TZ = server;
      pages.push(await renderOnServer(time));
    }
    expect(new Set(pages).size).toBe(1);
    expect(pages[0]).toContain(">2026-12-25 00:42 +09:00<");
    for (const visitor of ["America/New_York", "Asia/Seoul"]) {
      process.env.TZ = visitor;
      const { errors, times, texts } = await visit(pages[0] ?? "", time);
      expect(errors).toEqual([]);
      expect(times).toBe(1);
      expect(texts).toEqual(["2026-12-25 00:42 +09:00"]);
      expect(textOf(time)).toBe("2026-12-25 00:42 +09:00");
    }
  });

  test("is the app's `i18n.timeZone` where it names none", async () => {
    process.env.AKAN_PUBLIC_TIME_ZONE = "America/New_York";
    try {
      const at = new Date("2026-12-24T15:42:00Z");
      const html = await renderOnServer(<Time date={at} className="when" />);
      expect(html).toContain(">2026-12-24 10:42<");
      process.env.TZ = "Asia/Seoul";
      const { errors, times, texts } = await visit(html, <Time date={at} className="when" />);
      expect({ errors, times, texts }).toEqual({ errors: [], times: 1, texts: ["2026-12-24 10:42"] });
      expect(textOf(<Time date={at} timeZone="Asia/Seoul" />)).toBe("2026-12-25 00:42");
    } finally {
      delete process.env.AKAN_PUBLIC_TIME_ZONE;
    }
  });

  test("follows its clocks over a change, and through the hour that comes twice", () => {
    const written = (at: string, timeZone: string) =>
      textOf(<Time date={new Date(at)} timeZone={timeZone} format="MM-DD HH:mm Z" />);
    // New York's clocks skip the 02:30 Seoul shows, so a machine there cannot hold it as a time of its own.
    for (const machine of ["Europe/Paris", "America/New_York", "Etc/UTC"]) {
      process.env.TZ = machine;
      expect(written("2026-03-08T06:59:00Z", "America/New_York")).toBe("03-08 01:59 -05:00");
      expect(written("2026-03-08T07:00:00Z", "America/New_York")).toBe("03-08 03:00 -04:00");
      expect(written("2026-03-07T17:30:00Z", "Asia/Seoul")).toBe("03-08 02:30 +09:00");
      expect(written("2026-11-01T05:30:00Z", "America/New_York")).toBe("11-01 01:30 -04:00");
      expect(written("2026-11-01T06:30:00Z", "America/New_York")).toBe("11-01 01:30 -05:00");
      expect(written("1880-01-01T12:00:00Z", "America/New_York")).toBe("01-01 07:03 -04:56");
      expect(written("2026-04-04T15:15:00Z", "Australia/Lord_Howe")).toBe("04-05 01:45 +10:30");
    }
  });

  test("is the visitor's own where a machine does not know the name, which it says once", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    const inZone = (timeZone: string) => (
      <Time date={new Date("2026-12-24T15:42:00Z")} timeZone={timeZone} className="when" />
    );
    process.env.TZ = "Etc/UTC";
    const [unknown, known] = [await renderOnServer(inZone("KST")), await renderOnServer(inZone("Asia/Seoul"))];
    expect(unknown).toContain(">2026-12-24 15:42<");

    process.env.TZ = "America/New_York";
    for (const [html, onPage, expected] of [
      [unknown, "KST", "2026-12-24 10:42"],
      [unknown, "Asia/Seoul", "2026-12-25 00:42"],
      [known, "KST", "2026-12-24 10:42"],
    ] as const) {
      const { errors, text, times } = await visit(html, inZone(onPage));
      expect({ errors, text, times }).toEqual({ errors: [], text: expected, times: 1 });
    }
    expect(textOf(inZone("KST"))).toBe("2026-12-24 10:42");
    const warned = warn.mock.calls.map(([message]) => String(message));
    warn.mockRestore();
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('"KST"');
  });

  test("writes in the page's language", () => {
    lang = "ko";
    const at = new Date("2026-12-24T15:42:00Z");
    expect(textOf(<Time date={at} timeZone="Asia/Seoul" format="MMMM D일 dddd A h:mm" />)).toBe(
      "12월 25일 금요일 오전 12:42",
    );
    process.env.TZ = "Asia/Seoul";
    expect(textOf(<Time date={at} format="dddd" />)).toBe("금요일");
  });

  test.each([
    ["en", "LL", "December 25, 2026"],
    ["en", "ll LT", "Dec 25, 2026 12:42 AM"],
    ["en", "[LL] L", "LL 12/25/2026"],
    ["ko", "LL", "2026년 12월 25일"],
    ["ko", "ll LT", "2026년 12월 25일 오전 12:42"],
  ])("writes a long date as %s does, by %s", (language, format, expected) => {
    lang = language;
    const at = new Date("2026-12-24T15:42:00Z");
    process.env.TZ = "Etc/UTC";
    expect(textOf(<Time date={at} timeZone="Asia/Seoul" format={format} />)).toBe(expected);
    process.env.TZ = "Asia/Seoul";
    expect(textOf(<Time date={at} format={format} />)).toBe(expected);
    expect(dayjs(at).format("LL")).toBe("LL");
  });

  test("writes what a dayjs plugin of the app adds to the format", async () => {
    dayjs.extend((await import("dayjs/plugin/advancedFormat.js")).default);
    const at = new Date("2026-12-24T15:42:00Z");
    expect(textOf(<Time date={at} timeZone="Asia/Seoul" format="MMM Do, [Q]Q" />)).toBe("Dec 25th, Q4");
    expect(textOf(<Time date={at} timeZone="Asia/Seoul" format="LL [Q]Q" />)).toBe("December 25, 2026 Q4");
  });
});

test("Time draws nothing for null and --:-- for a date field nobody set", () => {
  expect(textOf(<Time date={null} />)).toBe("");
  expect(textOf(<Time date={dayjs(new Date(-1))} />)).toBe("--:--");
  expect(textOf(<Time date={dayjs("never")} timeZone="Asia/Seoul" />)).toBe("--:--");
  process.env.TZ = "Etc/UTC";
  expect(textOf(<Time date={new Date(0)} format="YYYY-MM-DD" />)).toBe("1970-01-01");
});
