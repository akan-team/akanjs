import { expect, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { clockOf, readBy } from "./namedClock";

const methods = Object.getPrototypeOf(dayjs());

const datesMadeBy = (compare: () => unknown) => {
  const { parse } = methods;
  let count = 0;
  methods.parse = function (config: unknown) {
    count += 1;
    parse.call(this, config);
  };
  try {
    compare();
  } finally {
    methods.parse = parse;
  }
  return count;
};

test("once a place is named, two dates of no place are compared at the cost they had before", () => {
  const [date, other] = [dayjs("2027-03-27T23:00:00Z"), dayjs("2027-03-28T10:00:00Z")];
  const costs = () =>
    [
      () => date.isSame(other, "day"),
      () => date.isBefore("2027-03-28"),
      () => date.isAfter(other),
      () => date.diff(other, "day"),
    ].map(datesMadeBy);
  const before = costs();
  readBy(clockOf("Europe/Berlin"), date);
  expect(costs()).toEqual(before);
});

test("a copy of this module in another bundle leaves dayjs as the first one made it", async () => {
  readBy(clockOf("Europe/Berlin"), dayjs());
  const { parse, toDate, isSame, diff } = methods;
  const copy: typeof import("./namedClock") = await import(`${import.meta.dir}/namedClock.ts?copy`);
  const date = copy.readBy(copy.clockOf("Europe/Berlin"), dayjs("2027-03-27T23:00:00Z"));
  expect([methods.parse, methods.toDate, methods.isSame, methods.diff]).toEqual([parse, toDate, isSame, diff]);
  expect(date.add(1, "day").format("YYYY-MM-DD HH:mm")).toBe("2027-03-29 00:00");
  expect(date.isSame(readBy(clockOf("Europe/Berlin"), dayjs("2027-03-28T20:00:00Z")), "day")).toBe(true);
});
