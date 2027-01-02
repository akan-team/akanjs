import "../../test/registerDom";
import { afterEach, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

const own = process.env.TZ;
afterEach(() => {
  process.env.TZ = own;
});

test.each([
  ["no zone of its own", undefined],
  ["the zone of a place", "Europe/Berlin"],
])("a sent date is known by what its field shows: %s", async (_name, timeZone) => {
  process.env.TZ = "Asia/Seoul";
  const { setTestEnv, l } = await import("../testHelpers.fixture");
  setTestEnv("sentplacetest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  const { dayjs } = await import("akanjs/base");
  const { DatePicker } = await import("../DatePicker");
  const { carriedBy } = await import("./sentFields");
  const at = dayjs("2027-03-28T07:00:00Z");
  const page = document.createElement("div");
  page.innerHTML = renderToString(<DatePicker showTime timeZone={timeZone} value={at} onChange={() => undefined} />);
  const field = page.querySelector("input") as HTMLInputElement;
  expect(field.value).toBe(timeZone ? "2027-03-28T09:00" : "2027-03-28T16:00");
  expect(carriedBy([field], [at.toDate()])()).toEqual([field]);
  expect(carriedBy([field], [at.add(1, "hour").toDate()])()).toEqual([]);
});

test("a zone only the server knew leaves the field its visitor's clock", async () => {
  process.env.TZ = "Asia/Seoul";
  const { carriedBy } = await import("./sentFields");
  const page = document.createElement("div");
  page.innerHTML = `<input type="datetime-local" value="2027-03-28T16:00" data-time-zone="Nowhere/Town">`;
  const field = page.querySelector("input") as HTMLInputElement;
  expect(carriedBy([field], [new Date("2027-03-28T07:00:00Z")])()).toEqual([field]);
});
