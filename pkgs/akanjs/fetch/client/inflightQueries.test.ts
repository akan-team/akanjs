import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { StaleReads } from "../staleReads";
import { InflightQueries } from "./inflightQueries";

const copy = (value: unknown) => structuredClone(value);
const counted = <T>(answer: () => T) => {
  const calls = { num: 0 };
  const start = async () => {
    calls.num += 1;
    return answer();
  };
  return { calls, start };
};
let clock: ReturnType<typeof spyOn> | null = null;
const at = (now: number) => {
  clock?.mockRestore();
  clock = spyOn(Date, "now").mockReturnValue(now);
};

afterEach(() => {
  clock?.mockRestore();
  clock = null;
});

describe("InflightQueries answering a query again within its reuse window", () => {
  test("answers a second call from the first one's answer, and asks again once the window has passed", async () => {
    const queries = new InflightQueries(copy);
    const { calls, start } = counted(() => ({ orgs: ["a"] }));
    at(1_000);
    expect(await queries.claim("orgs", start, undefined, 30_000)).toEqual({ orgs: ["a"] });
    at(30_999);
    expect(await queries.claim("orgs", start, undefined, 30_000)).toEqual({ orgs: ["a"] });
    expect(calls.num).toBe(1);

    at(31_000);
    await queries.claim("orgs", start, undefined, 30_000);
    expect(calls.num).toBe(2);
  });

  test("hands each caller its own copy, so one changing its answer leaves the next one's whole", async () => {
    const queries = new InflightQueries(copy);
    const { start } = counted(() => ({ orgs: ["a"] }));
    const first = await queries.claim("orgs", start, undefined, 30_000);
    first.orgs.push("mine");
    const second = await queries.claim("orgs", start, undefined, 30_000);
    second.orgs.push("mine too");
    expect(await queries.claim("orgs", start, undefined, 30_000)).toEqual({ orgs: ["a"] });
  });

  test("a call that names no window always asks, and leaves nothing for one that does", async () => {
    const queries = new InflightQueries(copy);
    const { calls, start } = counted(() => 1);
    await queries.claim("count", start);
    await queries.claim("count", start);
    expect(calls.num).toBe(2);
    await queries.claim("count", start, undefined, 30_000);
    expect(calls.num).toBe(3);
    await queries.claim("count", start, undefined, 30_000);
    expect(calls.num).toBe(3);
  });

  test("a write, an event and a refresh each drop what is held", async () => {
    const queries = new InflightQueries(copy);
    const { calls, start } = counted(() => 1);
    const ask = () => queries.claim("count", start, undefined, 30_000);

    await ask();
    await queries.writing(async () => undefined);
    await ask();
    expect(calls.num).toBe(2);

    queries.detach();
    await ask();
    expect(calls.num).toBe(3);

    StaleReads.mark();
    await ask();
    expect(calls.num).toBe(4);

    await queries.writing(async () => undefined, true);
    await ask();
    expect(calls.num).toBe(4);
  });

  test("an answer that lands after a write is not kept, since it may be what the write replaced", async () => {
    const queries = new InflightQueries(copy);
    const releases: ((value: number) => void)[] = [];
    const slow = () => new Promise<number>((resolve) => releases.push(resolve));
    const early = queries.claim("count", slow, undefined, 30_000);
    queries.forget();
    releases[0]?.(1);
    expect(await early).toBe(1);

    const late = queries.claim("count", slow, undefined, 30_000);
    releases[1]?.(2);
    expect(await late).toBe(2);
    expect(releases.length).toBe(2);
  });

  test("keeps the 200 most recent answers", async () => {
    const queries = new InflightQueries(copy);
    const calls = new Map<string, number>();
    const ask = (key: string) =>
      queries.claim(key, async () => calls.set(key, (calls.get(key) ?? 0) + 1).get(key), undefined, 30_000);
    for (let i = 0; i <= 200; i++) await ask(`q${i}`);
    await ask("q200");
    await ask("q1");
    await ask("q0");
    expect([calls.get("q200"), calls.get("q1"), calls.get("q0")]).toEqual([1, 1, 2]);
  });
});
