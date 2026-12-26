import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, arraiedModel, Binary, dayjs, enumOf, Float, ID, Int, Upload } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { type BuildEndpoint, Public } from "akanjs/signal";
import { type WireClient, wireServerOf } from "./wireServer.fixture";

class WireColor extends enumOf("wireColor", ["red", "초록", "with space", "a,b"] as const) {}
class WireLevel extends enumOf("wireLevel", [0, 1, 2] as const) {}
class WireInner extends via((f) => ({
  label: f(String, { default: "" }),
  at: f(Date).optional(),
  n: f(Float, { default: 0 }),
})) {}
ConstantRegistry.buildScalar("wireInner", WireInner, { WireInner });
class WireOuter extends via((f) => ({
  name: f(String, { default: "" }),
  int: f(Int, { default: 0 }),
  yes: f(Boolean, { default: false }),
  at: f(Date, { default: () => dayjs() }),
  maybeText: f(String).optional(),
  maybeInt: f(Int).optional(),
  color: f(WireColor, { default: "red" }),
  colors: f([WireColor]),
  level: f(WireLevel, { default: 0 }),
  any: f(Any).optional(),
  tags: f([String]),
  dates: f([Date]),
  grid: f([[Int]]),
  textOf: f(Map, { of: String }),
  dateOf: f(Map, { of: Date }),
  listOf: f(Map, { of: [Int] }),
  innerOf: f(Map, { of: WireInner as never }),
  inner: f(WireInner),
  maybeInner: f(WireInner).optional(),
  inners: f([WireInner]),
})) {}
ConstantRegistry.buildScalar("wireOuter", WireOuter, { WireOuter });

type Make = () => unknown;
//? mulberry32 with a fixed seed: a value that fails today fails again tomorrow.
let state = 20_261_225;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
};
const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)] as T;
const listOf = (make: Make, max = 3) => Array.from({ length: Math.floor(random() * (max + 1)) }, make);
const maybe = (make: Make) => (random() < 0.3 ? null : make());

const texts = [
  ...[" ", "a", "가나다", "👨‍👩‍👧 family", "line\nbreak\r\n", "a&b=c?d#e", "100%", "%41", "../x", "...", "a/b", "a\\b"],
  ...['"q"', "null", "undefined", "true", "0123", "1e3", "[1]", " [1]", '{"a":1}', "a,b", "+", "a+b", "\u0000z", "é"],
  ...["<script>", "NaN", "2026-01-01", "x".repeat(300)],
];
const ints = [0, 1, -1, 2_147_483_648, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 42];
const moments = [0, 1, -1, 1_767_225_600_123, 253_402_300_799_999, -62_103_974_400_000, 1_700_000_000_999];
const opens = [{ a: 1, b: [null, "x"] }, [1, "2"], [[1]], [], {}, "text", "42", 42, 0, false, "", { 가: { 나: "다" } }];
const make: Record<string, Make> = {
  String: () => pick(texts),
  Int: () => pick(ints),
  Float: () => pick([0, 0.1, -0.1, 1e-7, 1e21, 5e-324, Number.MAX_VALUE, 1_234_567.891, 3]),
  Boolean: () => random() < 0.5,
  Date: () => dayjs(pick(moments)),
  ID: () => pick(["1234567890abcdef12345678", "ffffffffffffffffffffffff"]),
  Any: () => pick<unknown>(opens),
  Binary: () => new Uint8Array(listOf(() => Math.floor(random() * 256), 20) as number[]),
  WireColor: () => pick(WireColor.values),
  WireLevel: () => pick(WireLevel.values),
  WireInner: () => new WireInner({ label: pick(["", ...texts]), at: maybe(make.Date), n: make.Float?.() } as never),
  WireOuter: () =>
    new WireOuter({
      name: pick(["", ...texts]),
      int: make.Int?.(),
      yes: make.Boolean?.(),
      at: make.Date?.(),
      maybeText: maybe(make.String as Make),
      maybeInt: maybe(make.Int as Make),
      color: make.WireColor?.(),
      colors: listOf(make.WireColor as Make),
      level: make.WireLevel?.(),
      any: make.Any?.(),
      tags: listOf(make.String as Make),
      dates: listOf(make.Date as Make),
      grid: listOf(() => listOf(make.Int as Make)),
      textOf: mapOf(make.String as Make),
      dateOf: mapOf(make.Date as Make),
      listOf: mapOf(() => listOf(make.Int as Make)),
      innerOf: mapOf(make.WireInner as Make),
      inner: make.WireInner?.(),
      maybeInner: maybe(make.WireInner as Make),
      inners: listOf(make.WireInner as Make),
    } as never),
};
const mapOf = (value: Make) =>
  new Map(listOf(() => [pick(["k", "가", "a.b", "", "x y"]), value()]) as [string, unknown][]);
const refs = { String, Int, Float, Boolean, Date, ID, Any, Binary, WireColor, WireLevel, WireInner, WireOuter };
const shapes = ["", "List", "Grid"] as const;
const shapeOf = (name: string, depth: number): unknown => {
  const one = make[name] as Make;
  return depth ? listOf(() => shapeOf(name, depth - 1)) : one();
};

//? A Map stays apart from a record, a date is its moment and `-0` is `0`, which JSON makes of it.
const plain = (value: unknown): unknown => {
  if (value === undefined || value === null) return null;
  if (dayjs.isDayjs(value) || value instanceof Date) return { "%date": value.valueOf() };
  if (value instanceof Uint8Array) return { "%bytes": [...value] };
  if (value instanceof Map) return { "%map": [...value].map(([key, item]) => [key, plain(item)]).sort() };
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object") return value === 0 ? 0 : value;
  const fields: Record<string, unknown> = {};
  for (const key in value) {
    const field = (value as Record<string, unknown>)[key];
    if (typeof field !== "function") fields[key] = plain(field);
  }
  return fields;
};

const received = new Map<string, unknown>();
const isParam = (name: string, depth = 0) => !depth && !["Any", "Binary", "WireInner", "WireOuter"].includes(name);
const endpoints = (build: BuildEndpoint) => {
  const { query, mutation, message } = build as unknown as Record<string, (ref: unknown, option: object) => Declared>;
  interface Declared {
    body: (name: string, ref: unknown, option?: object) => Declared;
    search: (name: string, ref: unknown) => Declared;
    param: (name: string, ref: unknown) => Declared;
    msg: (name: string, ref: unknown, option?: object) => Declared;
    exec: (run: (...args: unknown[]) => unknown) => unknown;
  }
  const option = { guards: [Public], nullable: true };
  const mounted: Record<string, unknown> = {};
  const keep =
    (key: string, at = 0) =>
    (...args: unknown[]) => {
      received.set(key, args[at]);
      return args[at];
    };
  for (const [name, single] of Object.entries(refs))
    for (const [depth, shape] of shapes.entries()) {
      const key = `${name}${shape}`;
      const ref: unknown = arraiedModel(single, depth);
      mounted[`body${key}`] = mutation?.(ref, option)
        .body("v", ref)
        .exec(keep(`body${key}`));
      mounted[`query${key}`] = query?.(ref, option)
        .search("v", ref)
        .exec(keep(`query${key}`));
      mounted[`form${key}`] = mutation?.(ref, { ...option, fileUpload: true })
        .body("file", Upload)
        .body("v", ref)
        .exec(keep(`form${key}`, 1));
      mounted[`msg${key}`] = message?.(ref, option)
        .msg("v", ref)
        .exec(keep(`msg${key}`));
      if (isParam(name, depth))
        mounted[`path${key}`] = query?.(ref, option)
          .param("v", ref)
          .exec(keep(`path${key}`));
    }
  return mounted;
};

const { server, open } = wireServerOf("testValuesArrive", { endpoints: endpoints as never });
let client: WireClient;
let socket: WireClient & { connect: () => void; disconnect: () => void };

beforeAll(async () => {
  await server.init();
  client = open();
  socket = open({ connect: true }) as typeof socket;
});
afterAll(async () => {
  socket.disconnect();
  await server.terminate();
});

const file = new File(["x"], "한글.txt");
const heard = (key: string, value: unknown) =>
  new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no answer to msg${key}`)), 2_000);
    const stop = (socket as unknown as Record<string, (hear: (answer: unknown) => void) => () => void>)[
      `listenMsg${key}`
    ]?.((answer) => {
      clearTimeout(limit);
      stop?.();
      resolve(answer);
    });
    void socket[`msg${key}`]?.(value);
  });
const ways: [way: string, send: (key: string, value: unknown) => Promise<unknown> | undefined][] = [
  ["body", (key, value) => client[`body${key}`]?.(value)],
  ["query", (key, value) => client[`query${key}`]?.(value)],
  ["path", (key, value) => client[`path${key}`]?.(value)],
  ["form", (key, value) => client[`form${key}`]?.(file, value)],
  ["msg", heard],
];

describe.each(Object.keys(refs))("%s arrives as it was sent, and so does the answer", (name) => {
  test.each(ways.filter(([way]) => way !== "path" || isParam(name)))("over %s", async (way, send) => {
    for (const [depth, shape] of shapes.entries()) {
      if (way === "path" && !isParam(name, depth)) continue;
      const key = `${name}${shape}`;
      for (let round = 0; round < 12; round += 1) {
        const value = shapeOf(name, depth);
        received.delete(`${way}${key}`);
        const answer = await send(key, value);
        const sent = plain(value);
        expect({ key, received: plain(received.get(`${way}${key}`)) }).toEqual({ key, received: sent });
        expect({ key, answer: plain(answer) }).toEqual({ key, answer: sent });
      }
    }
  });
});
