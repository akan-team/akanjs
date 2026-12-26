import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { act } from "react";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { l, mountAsync, setTestEnv } from "../testHelpers.fixture";

let Messages: typeof import("./Messages").Messages;
let isServed = true;
let asked = 0;
const giveNotices = mock(() => undefined);
//? A failed `import()` runs its module again at the next one, as `akan build` has a page fetch it again.
mock.module("./PageNotices", () => {
  asked++;
  if (!isServed) throw new TypeError("Failed to fetch dynamically imported module: /PageNotices.js");
  return { giveNotices, contentOf: () => null };
});

useFakeClock();

beforeAll(async () => {
  setTestEnv("noticesheldtest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {}, msg: {} } as never);
  ({ Messages } = await import("./Messages"));
});

let unmount: () => void = () => undefined;
const wait = (ms: number) => act(async () => void (await pass(ms)));

beforeEach(async () => {
  asked = 0;
  giveNotices.mockClear();
});
afterEach(() => unmount());

test("the notices are asked for no more once the page's messages have left", async () => {
  isServed = false;
  ({ unmount } = await mountAsync(<Messages />));
  await wait(2_100);
  unmount();
  await wait(60_000);
  expect(asked).toBe(1);
});

test("the first text somebody types asks for the notices at once, and once", async () => {
  isServed = false;
  ({ unmount } = await mountAsync(<Messages />));
  const field = document.body.appendChild(document.createElement("input"));
  const type = () => field.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(200);
  type();
  await wait(10);
  expect(asked).toBe(1);
  type();
  await wait(900);
  expect(asked).toBe(1);
  await wait(100);
  expect(asked).toBe(2);
  field.remove();
});

test("the notices a server that restarts could not give are asked for again, ever later, until they are in", async () => {
  isServed = false;
  ({ unmount } = await mountAsync(<Messages />));
  const counts: number[] = [];
  for (const ms of [1_900, 200, 1_000, 1_500, 2_250, 3_375]) {
    await wait(ms);
    counts.push(asked);
  }
  expect([counts, giveNotices.mock.calls.length]).toEqual([[0, 1, 2, 3, 4, 5], 0]);
  isServed = true;
  await wait(6_000);
  expect([asked, giveNotices.mock.calls.length]).toEqual([6, 1]);
  await wait(600_000);
  expect(asked).toBe(6);
});
