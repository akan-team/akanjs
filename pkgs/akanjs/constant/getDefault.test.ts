import { describe, expect, test } from "bun:test";
import { Any, dayjs, FIELD_META, Int } from "akanjs/base";

import { defaultPlanOf, getDefault, hasMissingFieldValue, missingFieldValue } from "./getDefault";
import { via } from "./via";

const sharedTags = ["a"];
const thunkArgs: unknown[] = [];
const Address = via((field) => ({ city: field(String, { default: "Seoul" }), zip: field(String) }));
const Owner = via(
  via((field) => ({ name: field(String) })),
  () => ({}),
);
const Model = via((field) => ({
  title: field(String),
  count: field(Int),
  labels: field([String], { default: ["x"] }),
  tags: field([String], {
    default: ((doc: unknown) => {
      thunkArgs.push(doc);
      return sharedTags;
    }) as never,
  }),
  note: field(String).optional(),
  address: field(Address),
  spare: field(Address).optional(),
  owner: field(Owner),
  meta: field(Map, { of: String }),
  token: field.secret(String, { default: "seed" }),
}));
const fields = Model[FIELD_META];
const valueOf = (use: "form" | "read" | "write", key: string, thunkArg?: unknown) =>
  missingFieldValue(defaultPlanOf(fields, use), key, thunkArg);

describe("the missing field value rule", () => {
  test("fills a form default: a secret is null, a thunk gets no argument and keeps its own array", () => {
    thunkArgs.length = 0;
    expect(getDefault<Record<string, unknown>>(fields)).toEqual({
      title: "",
      count: 0,
      labels: ["x"],
      tags: sharedTags,
      note: null,
      address: { city: "Seoul", zip: "" },
      spare: null,
      owner: null,
      meta: undefined,
      token: null,
    });
    expect(valueOf("form", "tags")).toBe(sharedTags);
    expect(thunkArgs).toEqual([undefined, undefined]);
    expect(valueOf("form", "labels")).not.toBe(valueOf("form", "labels"));
  });

  test("fills a stored document read back: the declared default, the document as the thunk argument, a copied array", () => {
    thunkArgs.length = 0;
    const payload = { title: "stored" };
    expect(valueOf("read", "tags", payload)).toEqual(["a"]);
    expect(valueOf("read", "tags", payload)).not.toBe(sharedTags);
    expect(thunkArgs).toEqual([payload, payload]);
    expect(valueOf("read", "token")).toBe("seed");
    expect(valueOf("read", "title")).toBe("");
    expect(valueOf("read", "note")).toBeNull();
    expect(valueOf("read", "address")).toEqual({ city: "Seoul", zip: "" });
    expect(valueOf("read", "owner")).toBeNull();
    expect(valueOf("read", "meta")).toBeNull();
  });

  test("fills a write only from what the model declares: a default or a constructible scalar", () => {
    const declared = defaultPlanOf(fields, "write");
    const filled = Object.keys(fields).filter((key) => hasMissingFieldValue(declared, key));
    expect(filled).toEqual(["labels", "tags", "address", "token"]);
    expect(valueOf("write", "title")).toBeUndefined();
    expect(valueOf("write", "token")).toBe("seed");
    expect(valueOf("write", "address")).toEqual({ city: "Seoul", zip: "" });
    expect(valueOf("write", "tags", { id: "1" })).not.toBe(sharedTags);
  });

  test("hands every row the declared object itself, so that a long list costs no copy", () => {
    const Tone = via((field) => ({ name: field(String) }));
    const declared = {
      look: { colors: ["red"] },
      bare: Object.assign(Object.create(null) as object, { list: ["x"] }),
      tone: new Tone({ name: "warm" }),
      scores: new Map([["a", 1]]),
    };
    const Theme = via((field) => ({
      look: field<object>(Any, { default: declared.look }),
      bare: field<object>(Any, { default: declared.bare }),
      tone: field(Tone, { default: declared.tone }),
      scores: field(Map, { of: Int, default: declared.scores }),
    }));
    Theme.getDefault();
    for (const use of ["form", "read", "write"] as const) {
      const plan = defaultPlanOf(Theme[FIELD_META], use);
      for (const [key, value] of Object.entries(declared)) expect(missingFieldValue(plan, key)).toBe(value);
    }
  });

  test("does not take a field named after an Object.prototype member for a declared one", () => {
    const Odd = via((field) => ({ constructor: field(String), valueOf: field(String).optional() }));
    const declared = defaultPlanOf(Odd[FIELD_META], "write");
    expect(hasMissingFieldValue(declared, "constructor")).toBe(false);
    expect(hasMissingFieldValue(declared, "valueOf")).toBe(false);
  });
});

describe("Model.getDefault()", () => {
  const Price = via((field) => ({ amount: field(Int, { default: 1 }), tags: field([String]) }));
  let calls = 0;
  const Stamp = via((field) => ({ note: field(String), serial: field(Int, { default: () => (calls += 1) }) }));
  const shared = { theme: "dark" };
  const paidAt = dayjs(1000);
  const Order = via((field) => ({
    tags: field([String]),
    labels: field([String], { default: ["x"] }),
    price: field(Price),
    rebate: field(Price, { default: { amount: 5, tags: ["r"] } as never }),
    refund: field(Price, { default: new Price({ amount: 7 }) }),
    fees: field([Price], { default: [{ amount: 9, tags: [] }] as never }),
    bare: field<{ list: string[] }>(Any, { default: Object.assign(Object.create(null), { list: ["x"] }) }),
    stamp: field(Stamp),
    serial: field(Int, { default: () => (calls += 1) }),
    look: field<object>(Any, { default: () => shared }),
    paidAt: field(Date, { default: paidAt }),
  }));

  test("answers its own arrays, plain objects and embedded values each time", () => {
    const first = Order.getDefault();
    const untouched = JSON.stringify({ ...first, stamp: null, serial: null });
    for (const list of [first.tags, first.labels, first.price.tags, first.rebate.tags, first.bare.list])
      list.push("leaked");
    for (const price of [first.price, first.rebate, first.refund, first.fees[0]]) price.amount += 100;
    const second = Order.getDefault();
    expect(JSON.stringify({ ...second, stamp: null, serial: null })).toBe(untouched);
    expect(second.refund).toBeInstanceOf(Price);
    expect(second).toMatchObject({ labels: ["x"], rebate: { amount: 5, tags: ["r"] }, refund: { amount: 7 } });
    expect(second.paidAt).toBe(paidAt);
  });

  test("runs each function again, inside an embedded value too, and copies what it answers", () => {
    const first = Order.getDefault();
    const second = Order.getDefault();
    expect([second.serial, second.stamp.serial]).toEqual([first.serial + 2, first.stamp.serial + 2]);
    expect(second.look).toEqual(shared);
    expect(second.look).not.toBe(shared);
  });
});
