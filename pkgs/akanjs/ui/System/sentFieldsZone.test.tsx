import "../../test/registerDom";
import { afterAll, expect, test } from "bun:test";

const own = process.env.TZ;
process.env.AKAN_PUBLIC_TIME_ZONE = "America/New_York";
afterAll(() => {
  process.env.TZ = own;
  delete process.env.AKAN_PUBLIC_TIME_ZONE;
});

test("a sent date is known by the wall clock of the app's zone, which its field shows", async () => {
  process.env.TZ = "Asia/Seoul";
  const { carriedBy } = await import("./sentFields");
  const field = document.createElement("input");
  field.type = "text";
  field.value = "2026-12-24T19:30";
  Object.defineProperty(field, "type", { value: "datetime-local" });
  expect(carriedBy([field], [new Date("2026-12-25T00:30:00Z")])()).toEqual([field]);
});
