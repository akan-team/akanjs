import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { DocumentRowView } from "akanjs/document";
import type { LiveChange } from "akanjs/service";
import { type ChangedRows, LiveChangeLog } from "./liveChangeLog";

const parse = (text: string) => ({ doc: JSON.parse(text) as Record<string, unknown> }) as DocumentRowView;
const news = { category: "news" };
const inNews = ({ next, previous }: ChangedRows) =>
  [next, previous].some((row) => (row?.doc as { category?: string } | undefined)?.category === "news");
const change = (category: string, previous?: string, title = ""): LiveChange => ({
  refName: "article",
  next: JSON.stringify({ category, title }),
  ...(previous ? { previous: JSON.stringify({ category: previous, title }) } : {}),
});

const newLog = (option?: { maxBytes?: number }) => {
  const log = new LiveChangeLog(option);
  log.track("article", parse);
  return log;
};
/** Servers of one app: each hears a mark at the start, and every change in the order `say` is called. */
const newApp = (count: number) => {
  const logs = Array.from({ length: count }, () => newLog());
  for (const log of logs) log.placed("article", "mark");
  let ids = 0;
  const say = (writer: number, said: LiveChange) => {
    const id = `change-${ids++}`;
    logs[writer].wrote(id, said);
    for (const [idx, log] of logs.entries()) {
      if (idx === writer) log.placed("article", id);
      else log.heard(said, id);
    }
  };
  return { logs, say };
};
const read = (log: LiveChangeLog, query: unknown = news) => log.cursor("article", query) as string;
const isCurrent = (log: LiveChangeLog, cursors: string[], query: unknown = news) =>
  log.vouches("article", query, cursors, inNews);

afterEach(() => {
  setSystemTime();
});

describe("LiveChangeLog", () => {
  test("one server vouches for a list another one read, until a change the room would show, whoever wrote it", () => {
    for (const writer of [0, 1, 2]) {
      const { logs, say } = newApp(3);
      say(writer, change("news"));
      const cursor = read(logs[0]);
      expect(isCurrent(logs[1], [cursor])).toBe(true);
      say(writer, change("sports"));
      expect(isCurrent(logs[1], [cursor])).toBe(true);
      say(writer, change("sports", "news"));
      expect(logs.map((log) => isCurrent(log, [cursor]))).toEqual([false, false, false]);
      expect(isCurrent(logs[1], [read(logs[2])])).toBe(true);
    }
  });

  test("the oldest of several cursors decides, and one it does not know refuses them all", () => {
    const { logs, say } = newApp(2);
    const before = read(logs[0]);
    say(1, change("news"));
    const after = read(logs[0]);
    expect(isCurrent(logs[1], [after])).toBe(true);
    expect(isCurrent(logs[1], [after, before])).toBe(false);
    expect(isCurrent(logs[1], [after, "a.b.c"])).toBe(false);
    expect(isCurrent(logs[1], [])).toBe(false);
    for (const forged of ["", "..", `${after}x`, after.replace(/^[^.]+/, "zzzzzzzz")])
      expect(isCurrent(logs[1], [forged])).toBe(false);
  });

  test("a change of its own that has no place in the order yet counts as written since", () => {
    const [log] = newApp(1).logs;
    const cursor = read(log);
    log.wrote("own", change("news"));
    expect(isCurrent(log, [cursor])).toBe(false);
  });

  test("a server that started after the read, or lost the order since, does not vouch, and one marked since does", () => {
    const { logs } = newApp(1);
    const cursor = read(logs[0]);
    const later = newLog();
    expect(isCurrent(later, [cursor])).toBe(false);
    later.placed("article", "later");
    expect(isCurrent(later, [cursor])).toBe(false);

    logs[0].lost();
    expect(isCurrent(logs[0], [cursor])).toBe(false);
    expect(isCurrent(logs[0], [read(logs[0])])).toBe(false);
    logs[0].placed("article", "return");
    expect(isCurrent(logs[0], [cursor])).toBe(false);
    expect(isCurrent(logs[0], [read(logs[0])])).toBe(true);
  });

  test("a cursor holds for the query it was read with, a date in it aside", () => {
    const [log] = newApp(1).logs;
    const since = (day: number) => ({ category: "news", createdAt: { gte: new Date(Date.UTC(2026, 0, day)) } });
    const cursor = read(log, since(1));
    expect(isCurrent(log, [cursor], since(2))).toBe(true);
    expect(isCurrent(log, [cursor], { ...since(1), category: "sports" })).toBe(false);
  });

  test("a change an older server published, which names no id, still counts for a read before it", () => {
    const { logs, say } = newApp(2);
    say(0, change("sports"));
    const cursor = read(logs[0]);
    for (const log of logs) log.heard(change("news"));
    expect(isCurrent(logs[1], [cursor])).toBe(false);
    say(0, change("sports"));
    expect(isCurrent(logs[1], [read(logs[0])])).toBe(true);
  });

  test("a cursor is refused by its age alone, so it tells no caller whether the model was written", () => {
    for (const written of [false, true]) {
      setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const { logs, say } = newApp(2);
      const cursor = read(logs[0]);
      setSystemTime(new Date("2026-01-01T00:04:59Z"));
      if (written) say(0, change("sports"));
      expect(isCurrent(logs[1], [cursor])).toBe(true);
      setSystemTime(new Date("2026-01-01T00:05:01Z"));
      expect(isCurrent(logs[1], [cursor])).toBe(false);
      setSystemTime(new Date("2026-01-01T03:00:00Z"));
      if (written) say(0, change("sports"));
      expect(isCurrent(logs[1], [read(logs[0])])).toBe(true);
    }
  });

  test("no two cursors compare equal, and none shows the change it stands on", () => {
    const { logs, say } = newApp(1);
    const digestOf = (cursor: string) => cursor.split(".")[2];
    const idle = [read(logs[0]), read(logs[0])];
    say(0, change("sports"));
    const written = read(logs[0]);
    expect(new Set([...idle, written].map(digestOf)).size).toBe(3);
    expect(written).not.toContain("change-0");
    expect(written).toMatch(/^[0-9a-z]{8}\.[\w-]{12}\.[0-9a-f]{32}$/);
  });

  test("a clock that differs between two servers does not hide a change", () => {
    setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { logs, say } = newApp(2);
    say(0, change("sports"));
    setSystemTime(new Date("2026-01-01T00:01:00Z"));
    const ahead = read(logs[0]);
    setSystemTime(new Date("2025-12-31T23:59:00Z"));
    const behind = read(logs[0]);
    setSystemTime(new Date("2026-01-01T00:00:01Z"));
    expect(isCurrent(logs[1], [ahead, behind])).toBe(true);
    say(1, change("news"));
    expect(isCurrent(logs[1], [ahead])).toBe(false);
    expect(isCurrent(logs[1], [behind])).toBe(false);
  });

  test("past its byte budget it keeps the newest changes and accepts ages in steps, not the span it still holds", () => {
    const ages = [2, 9, 11, 40, 59, 61, 200];
    const acceptedWith = (perSecond: number) => {
      const start = Date.UTC(2026, 0, 1);
      setSystemTime(new Date(start));
      const log = newLog({ maxBytes: 200_000 });
      log.placed("article", "mark");
      const cursors = new Map<number, string>();
      for (let second = 0; second < 300; second += 1) {
        setSystemTime(new Date(start + second * 1_000));
        for (const age of ages) if (second === 300 - age) cursors.set(age, read(log));
        for (let n = 0; n < perSecond; n += 1)
          log.heard(change("sports", undefined, "x".repeat(400)), `${second}-${n}`);
      }
      setSystemTime(new Date(start + 300_000));
      return ages.filter((age) => isCurrent(log, [cursors.get(age) as string]));
    };
    expect(acceptedWith(0)).toEqual(ages);
    expect(acceptedWith(1)).toEqual([2, 9, 11, 40, 59]);
    expect(acceptedWith(2)).toEqual([2, 9, 11, 40, 59]);
    expect(acceptedWith(4)).toEqual([2, 9]);
    expect(acceptedWith(8)).toEqual([2, 9]);
  });

  test("of a model that is written without a pause it keeps the newest changes only, and a room is asked those", () => {
    const start = Date.UTC(2026, 0, 1);
    setSystemTime(new Date(start));
    const log = newLog();
    log.placed("article", "mark");
    const cursors = new Map<number, string>();
    const perSecond = Math.ceil(LiveChangeLog.maxEntries / 100);
    for (let second = 0; second < 300; second += 1) {
      setSystemTime(new Date(start + second * 1_000));
      if ([240, 250, 295].includes(second)) cursors.set(300 - second, read(log));
      for (let n = 0; n < perSecond; n += 1) log.heard(change("sports"), `${second}-${n}`);
    }
    setSystemTime(new Date(start + 300_000));
    let asked = 0;
    const askedFor = (age: number) => {
      asked = 0;
      const isVouched = log.vouches("article", news, [cursors.get(age) as string], () => ++asked < 0);
      return { isVouched, asked };
    };
    expect(askedFor(5)).toEqual({ isVouched: true, asked: 5 * perSecond });
    expect(askedFor(50)).toEqual({ isVouched: true, asked: 50 * perSecond });
    expect(askedFor(60).asked).toBeLessThanOrEqual(LiveChangeLog.maxEntries);

    const idle = newLog();
    idle.placed("article", "mark");
    setSystemTime(new Date(start));
    const old = read(idle);
    for (let n = 0; n < LiveChangeLog.maxEntries * 2; n += 1) idle.heard(change("sports"), `at-once-${n}`);
    setSystemTime(new Date(start + 11_000));
    expect(isCurrent(idle, [old])).toBe(false);
    expect(isCurrent(idle, [read(idle)])).toBe(true);
  });

  test("own changes a dead link never places are dropped for the budget too", () => {
    const log = newLog({ maxBytes: 10_000 });
    log.placed("article", "mark");
    const cursor = read(log);
    for (let n = 0; n < 50; n += 1) log.wrote(`own-${n}`, change("sports", undefined, "x".repeat(400)));
    expect(isCurrent(log, [cursor])).toBe(false);
  });
});
