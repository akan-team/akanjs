import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, enumOf, Float, getApiPrefix, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { Public } from "akanjs/signal";
import { type WireClient, wireServerOf } from "./wireServer.fixture";

class AddressRange extends via((f) => ({ from: f(Date), sizes: f([Int]) })) {}
ConstantRegistry.buildScalar("addressRange", AddressRange, { AddressRange });

class RoomSize extends enumOf("testAddressRoomSize", ["small", "large"] as const) {}

let runs = 0;
const rows = [100, 400, 700].map((ms) => dayjs(1_767_225_600_000 + ms));
const { server, open } = wireServerOf("testAddressArgs", {
  endpoints: ({ query }) => {
    const guards = { guards: [Public] };
    return {
      after: query([Date], guards)
        .search("at", Date)
        .exec((at) => rows.filter((row) => !at || row.valueOf() > at.valueOf()) as never),
      until: query([Date], guards)
        .param("at", Date)
        .exec((at) => rows.filter((row) => row.valueOf() <= at.valueOf()) as never),
      among: query([Date], guards)
        .search("days", [Date])
        .exec((days) => (days ?? []) as never),
      anyList: query(Any, guards)
        .search("items", [Any])
        .exec((items) => items as never),
      anyGrid: query(Any, guards)
        .search("cells", [[Any]])
        .exec((cells) => cells as never),
      intGrid: query(Any, guards)
        .search("cells", [[Int]])
        .exec((cells) => cells as never),
      dateGrid: query([[Date]], guards)
        .search("cells", [[Date]])
        .exec((cells) => (cells ?? []) as never),
      idList: query([ID], guards)
        .search("ids", [ID])
        .exec((ids) => (ids ?? []) as never),
      keptSince: query(Int, { ...guards, cache: 60_000 })
        .search("at", Date)
        .search("items", [Any])
        .exec(() => (runs += 1)),
      inRange: query(AddressRange, guards)
        .search("range", AddressRange)
        .exec((range) => range as never),
      boxes: query(Any, guards)
        .search("least", Int)
        .search("ratio", Float)
        .search("isOpen", Boolean)
        .search("since", Date)
        .search("size", RoomSize)
        .search("range", AddressRange)
        .search("filter", Any)
        .search("beds", [Int])
        .search("title", String)
        .search("roomId", ID)
        .search("tags", [String])
        .exec((...args) => args as never),
      named: query(String, guards)
        .param("name", String)
        .exec((name) => name),
      ofTwo: query([String], guards)
        .param("first", String)
        .param("second", String)
        .exec((first, second) => [first, second]),
    };
  },
});
let client: WireClient;
const asked: string[] = [];
const { fetch: sent } = globalThis;

beforeAll(async () => {
  await server.init();
  client = open();
  globalThis.fetch = Object.assign((url: string, init?: RequestInit) => {
    asked.push(url);
    return sent(url, init);
  }, sent);
});
afterAll(async () => {
  globalThis.fetch = sent;
  await server.terminate();
});

const isoOf = (days: unknown) => (days as { toISOString(): string }[]).map((day) => day.toISOString());
const lastAddress = () => new URL(asked.at(-1) ?? "");
const byHand = async (path: string) => {
  const response = await sent(`http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/${path}`);
  return { status: response.status, body: (await response.json()) as unknown };
};

describe("a date in an address", () => {
  test("keeps its milliseconds, in a query, in a list and in the path", async () => {
    expect(isoOf(await client.after?.(rows[1]))).toEqual(isoOf([rows[2]]));
    expect(await client.after?.(rows[2])).toEqual([]);
    expect(isoOf(await client.until?.(rows[0]))).toEqual(isoOf([rows[0]]));
    expect(isoOf(await client.among?.(rows))).toEqual(isoOf(rows));
    const grid = (await client.dateGrid?.([rows])) as unknown[];
    expect(isoOf(grid[0])).toEqual(isoOf(rows));
  });

  test("moves a list read by a date on by one row at a time", async () => {
    const seen: string[] = [];
    let at = dayjs(0);
    for (let page = 0; page < 5; page += 1) {
      const later = (await client.after?.(at)) as (typeof at)[];
      const next = later[0];
      if (!next) break;
      seen.push(next.toISOString());
      at = next;
    }
    expect(seen).toEqual(isoOf(rows));
  });

  test("is one text for one moment, whatever zone the caller is in", async () => {
    await client.after?.(rows[1]);
    expect(lastAddress().searchParams.get("at")).toBe("2026-01-01T00:00:00.400Z");
    await client.until?.(rows[1]);
    expect(decodeURIComponent(lastAddress().pathname)).toEndWith("/until/2026-01-01T00:00:00.400Z");
  });

  test("is still read as an older page spells it", async () => {
    const spelled = encodeURIComponent("Thu Jan 01 2026 09:00:00 GMT+0900 (Korean Standard Time)");
    const every = { status: 200, body: isoOf(rows) };
    expect(await byHand(`after?at=${spelled}`)).toEqual(every);
    expect(await byHand(`until/${spelled}`)).toEqual({ status: 200, body: [] });
  });
});

describe("a list in an address", () => {
  const lists: unknown[][] = [
    [],
    [1, { a: 2 }],
    ["a,b", "1", 1, true, " "],
    [[1, 2]],
    [[]],
    [[[1]]],
    [[1], [2]],
    ["[1]"],
  ];

  test.each(lists.map((list) => [list]))("of Any arrives as it was sent: %j", async (list) => {
    expect(await client.anyList?.(list)).toEqual(list);
  });

  test("of lists arrives as it was sent", async () => {
    for (const cells of [[], [[]], [[1]], [[1, 2], [3]], [[], []], [[-1, 0]]]) {
      expect(await client.intGrid?.(cells)).toEqual(cells);
      expect(await client.anyGrid?.(cells)).toEqual(cells);
    }
    expect(await client.anyGrid?.([[[1, 2]]])).toEqual([[[1, 2]]]);
    await expect(client.intGrid?.([["x"]])).rejects.toBeDefined();
  });

  test("of Any is read by an earlier server too, which parses each value of the name", async () => {
    for (const list of lists) {
      await client.anyList?.(list);
      expect(
        lastAddress()
          .searchParams.getAll("items")
          .map((text) => JSON.parse(text) as unknown),
      ).toEqual(list);
    }
  });

  test("of Any is still read as an older page and a hand-written call send it: one JSON array", async () => {
    const whole = (list: unknown) => encodeURIComponent(JSON.stringify(list));
    expect(await byHand(`anyList?items=${whole([1, { a: 2 }])}`)).toEqual({ status: 200, body: [1, { a: 2 }] });
    expect(await byHand(`anyList?items=${whole([[1, 2]])}`)).toEqual({ status: 200, body: [[1, 2]] });
    expect(await byHand("anyList?items=1&items=2")).toEqual({ status: 200, body: [1, 2] });
    expect(await byHand(`intGrid?cells=${whole([[1, 2], [3]])}`)).toEqual({ status: 200, body: [[1, 2], [3]] });
  });

  test("of lists that is no JSON is refused, as an older page's always was", async () => {
    expect((await byHand("intGrid?cells=1,2&cells=3")).status).toBe(400);
    expect((await byHand("intGrid?cells=3")).status).toBe(400);
  });

  test("of plain texts stays one value a text", async () => {
    const ids = ["1234567890abcdef12345678", "ffffffffffffffffffffffff"];
    expect(await client.idList?.(ids)).toEqual(ids);
    expect(lastAddress().searchParams.getAll("ids")).toEqual(ids);
  });
});

test("a cached answer is kept by value, however an address spells it", async () => {
  const since = async (at: string, ...items: string[]) => {
    const search = new URLSearchParams([["at", at], ...items.map((item) => ["items", item])]);
    return (await byHand(`keptSince?${search}`)).body;
  };
  const first = await since("2026-01-01T00:00:00.000Z", "1", "2");
  expect(await since("Thu Jan 01 2026 09:00:00 GMT+0900 (Korean Standard Time)", "[1,2]")).toBe(first);
  expect(await since("2026-01-01T00:00:00.400Z", "1", "2")).not.toBe(first);
  expect(await since("2026-01-01T00:00:00.000Z", " [1,2]")).not.toBe(first);
});

test("a scalar in a query arrives as it was sent", async () => {
  const range = { from: rows[1], sizes: [1, 2] };
  const answer = (await client.inRange?.(range)) as { from: { toISOString(): string }; sizes: number[] };
  expect([answer.from.toISOString(), answer.sizes]).toEqual([rows[1]?.toISOString() ?? "", [1, 2]]);
});

describe("a text in a path", () => {
  test("that is a step in the address is refused before the call", async () => {
    asked.length = 0;
    for (const call of [
      () => client.named?.("."),
      () => client.named?.(".."),
      () => client.ofTwo?.("..", "x"),
      () => client.ofTwo?.("x", ".."),
    ])
      await expect(call()).rejects.toMatchObject({ error: "base.error.invalidArgument", statusCode: 400 });
    expect(asked).toEqual([]);
  });

  test("that only looks like one arrives", async () => {
    for (const name of ["...", ".a", "a/..", "%2e%2e", "a\\..", "a b", "가"])
      expect(await client.named?.(name)).toBe(name);
  });
});

describe("an empty text in a query, which a form sends for a box left empty", () => {
  const boxes = async (search: string) => {
    const { status, body } = await byHand(`boxes?${search}`);
    return [status, body] as [number, unknown[] & { error?: string }];
  };

  test("is no value to a type that has no empty text", async () => {
    const [status, args] = await boxes("least=&ratio=&isOpen=&since=&size=&range=&filter=&beds=");
    expect([status, args]).toEqual([200, [null, null, null, null, null, null, null, [], null, null, []]]);
  });

  test("stays a text where one may be empty", async () => {
    expect((await boxes("title=&roomId=&tags="))[1].slice(8)).toEqual(["", "", [""]]);
  });

  test("is refused between the numbers of a list, where leaving it out would move the others", async () => {
    const [status, { error }] = await boxes("beds=1&beds=&beds=3");
    expect([status, error]).toEqual([400, "base.error.invalidArgument"]);
  });

  test("is not a blank one, nor the 0 that was typed", async () => {
    expect((await boxes("least=%20"))[0]).toBe(400);
    expect((await boxes("least=0&ratio=0"))[1].slice(0, 2)).toEqual([0, 0]);
  });
});
