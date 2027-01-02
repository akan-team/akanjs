import "../../test/registerDom";
import { beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { registerClientRuntime } from "akanjs/client";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { typedFields } from "./typedFields";

let isServed = true;
let asked = 0;
const begun = mock((_isLate: boolean) => undefined);
const left = mock(() => undefined);
class Page {
  constructor(_isKept: () => boolean, isLate: boolean) {
    begun(isLate);
  }
  leave = left;
}
//? A failed `import()` runs its module again at the next one, as `akan build` has a page fetch it again.
mock.module("./UnattendedPage", () => {
  asked++;
  if (!isServed) throw new TypeError("Failed to fetch dynamically imported module: /UnattendedPage.js");
  return { UnattendedPage: Page };
});

useFakeClock();

let giveNotices: typeof import("./PageNotices").giveNotices;

beforeAll(async () => {
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en" }), fetch: {}, msg: {} } as never);
  ({ giveNotices } = await import("./PageNotices"));
});
beforeEach(() => {
  asked = 0;
  begun.mockClear();
  left.mockClear();
});

test("a page without the choice never asks for what an unattended one needs", async () => {
  giveNotices(typedFields, { newVersion: "always" });
  giveNotices(typedFields);
  await pass(60_000);
  expect(asked).toBe(0);
});

test("a server that is away is asked again, and the page is told that it may have missed a new build", async () => {
  isServed = false;
  giveNotices(typedFields, { unattended: true });
  await pass(0);
  expect([asked, begun.mock.calls.length]).toEqual([1, 0]);
  await pass(1_000);
  expect(asked).toBe(2);
  isServed = true;
  await pass(1_500);
  expect(begun.mock.calls).toEqual([[true]]);
  await pass(600_000);
  expect(asked).toBe(3);
  giveNotices(typedFields);
  expect(left).toHaveBeenCalledTimes(1);
});

test("a choice taken back while its file is on the way begins nothing", async () => {
  giveNotices(typedFields, { unattended: true });
  giveNotices(typedFields);
  await pass(1_000);
  expect([begun.mock.calls.length, left.mock.calls.length]).toEqual([0, 0]);
});
