import "../../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { SerializedSignal } from "akanjs/signal";

import { FetchClient } from "../../fetch/client/fetchClient";
import { giveNotices } from "./PageNotices";
import { typedFields } from "./typedFields";

const returns = { refName: "Boolean" };
const text = (name: string) => ({ type: "body", name, refName: "String", nullable: true });
const signal = {
  refName: "form",
  slice: {},
  endpoint: {
    signIn: { type: "mutation", args: [text("mail"), text("word")], returns },
    rename: { type: "mutation", args: [text("name")], returns },
    save: { type: "mutation", args: [{ type: "body", name: "data", refName: "Any" }], returns },
    meet: { type: "mutation", args: [{ type: "body", name: "at", refName: "Date" }], returns },
    isTaken: { type: "query", args: [{ type: "search", name: "mail", refName: "String" }], returns },
  },
};

const network = spyOn(globalThis, "fetch");
let calls: FetchClient["handler"];
let form: HTMLFormElement;
let answers: ((status: number) => void)[] = [];

beforeAll(() => giveNotices(typedFields));
afterAll(() => {
  network.mockRestore();
  globalThis.__AKAN_ASK_RELOAD__ = undefined;
  globalThis.__AKAN_PART_NOTICES__ = undefined;
  globalThis.__AKAN_WRITE_SENT__ = undefined;
});
beforeEach(() => {
  form = document.body.appendChild(document.createElement("form"));
  calls = new FetchClient("https://app.example.com", {}, { form: signal as unknown as SerializedSignal }).handler;
  network.mockImplementation(
    (() =>
      new Promise((resolve) => {
        answers.push((status) => resolve(Response.json(status === 200, { status })));
      })) as unknown as typeof fetch,
  );
});
afterEach(() => {
  form.remove();
  answers = [];
});

const type = (field: HTMLInputElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
};
const typedIn = (value: string, kind = "text") => {
  const field = form.appendChild(document.createElement("input"));
  field.type = kind;
  type(field, value);
  return field;
};
const isLoss = () => {
  const error: Error & { isGone?: boolean } = new Error("gone");
  giveNotices(typedFields, { newVersion: "never" });
  const part = { isAwaited: false, missing: () => null, redraw: () => undefined };
  globalThis.__AKAN_PART_NOTICES__?.gone?.(part, error);
  return error.isGone === false;
};
const answered = async (write: unknown, status = 200) => {
  for (const answer of answers.splice(0)) answer(status);
  try {
    await write;
  } catch (error) {
    if (status === 200) throw error;
  }
  return isLoss();
};

describe("a field whose text a write has carried", () => {
  test("is no loss once the server took it, for the caller's next step already, a password as well", async () => {
    typedIn("ada@example.com");
    typedIn("correct horse", "password");
    const write = calls.signIn?.("ada@example.com", "correct horse");
    expect(isLoss()).toBe(true);
    expect(await answered(write)).toBe(false);
  });

  test("still is one where the write was refused, and no longer after one that was not", async () => {
    typedIn("ada@example.com");
    typedIn("wrong", "password");
    expect(await answered(calls.signIn?.("ada@example.com", "wrong"), 401)).toBe(true);
    expect(await answered(calls.signIn?.("ada@example.com", "wrong"))).toBe(false);
  });

  test("is told of the end of a write, whether the server took it or not", async () => {
    const ends: boolean[] = [];
    globalThis.__AKAN_WRITE_SENT__ = () => (isTaken) => void ends.push(isTaken);
    const write = calls.rename?.("Ada");
    expect(ends).toEqual([]);
    await answered(write, 500);
    globalThis.__AKAN_WRITE_SENT__ = () => (isTaken) => void ends.push(isTaken);
    await answered(calls.rename?.("Ada"));
    expect(ends).toEqual([false, true]);
  });

  test("still is one where it was typed into again while the answer was on its way", async () => {
    const name = typedIn("Ada");
    const write = calls.rename?.("Ada");
    type(name, "Ada L");
    expect(await answered(write)).toBe(true);
    expect(await answered(calls.rename?.("Ada L"))).toBe(false);
    type(name, "Ada Lo");
    expect(isLoss()).toBe(true);
  });

  test("leaves the other fields of its form as they are", async () => {
    const [name, ...others] = ["Ada", "Lovelace", "London", "poetry", "engines"].map((value) => typedIn(value));
    expect(await answered(calls.rename?.(name?.value))).toBe(true);
    expect(await answered(calls.save?.({ about: others.map((field) => ({ value: field.value })) }))).toBe(false);
  });

  test("is known where the app sent it in the form it stores", async () => {
    for (const [shown, sent] of [
      [" Ada@Example.com ", "ada@example.com"],
      ["010-1234-5678", "01012345678"],
      ["1,250", 1250],
      ["!!!", "!!!"],
    ] as const) {
      const field = typedIn(shown);
      expect([shown, await answered(calls.save?.({ sent }))]).toEqual([shown, false]);
      field.remove();
    }
  });

  test("is known by the wall clock its date field shows", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "Asia/Seoul";
    for (const [kind, shown] of [
      ["date", "2026-12-26"],
      ["datetime-local", "2026-12-26T00:30"],
      ["time", "00:30"],
    ] as const) {
      const field = typedIn(shown, kind);
      expect([kind, await answered(calls.meet?.(new Date("2026-12-25T15:30:00Z")))]).toEqual([kind, false]);
      field.remove();
    }
    process.env.TZ = zone;
  });

  test("is known by the day its date field shows, which the app keeps as a text", async () => {
    typedIn("2026-12-26", "date");
    expect(await answered(calls.rename?.("2026-12-26"))).toBe(false);
  });

  test("is not known by a part of a text, by a name in the data, or by what a read asks for", async () => {
    const field = typedIn("Ada");
    expect(await answered(calls.save?.({ ada: "Ada Lovelace", none: null }))).toBe(true);
    expect(await answered(calls.isTaken?.("Ada"))).toBe(true);
    type(field, "7");
    expect(await answered(calls.save?.({ picture: new Uint8Array([7]) }))).toBe(true);
    type(field, "???");
    expect(await answered(calls.save?.({ said: "!!!" }))).toBe(true);
  });

  test("takes the ticks of its form with it once no other text of that form is left", async () => {
    const name = typedIn("Ada");
    const city = typedIn("London");
    typedIn("on", "checkbox");
    expect(await answered(calls.rename?.("Ada"))).toBe(true);
    city.remove();
    expect(isLoss()).toBe(true);
    type(name, "Ada");
    expect(await answered(calls.rename?.("Ada"))).toBe(false);
  });
});

test("a file that was picked is no loss, though its field goes on naming it", () => {
  const field = form.appendChild(document.createElement("input"));
  field.type = "file";
  Object.defineProperty(field, "value", { value: "C:\\fakepath\\photo.png" });
  field.dispatchEvent(new Event("input", { bubbles: true }));
  expect(isLoss()).toBe(false);
});
