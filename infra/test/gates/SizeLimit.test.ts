import { expect, test } from "bun:test";
import { GrowthNotes } from "../growth/GrowthNotes";
import { SizeLimit } from "./SizeLimit";

const recorded = { "csr/": 1_000_000 };
const fails = (value: number, base?: number) => {
  const reference = base === undefined ? undefined : { measured: { "csr/": base }, notes: new GrowthNotes() };
  const metric = { metric: "csr/", value, unit: "bytes" as const, slackOf: SizeLimit.bytes };
  const { limit, from } = SizeLimit.row(metric, { recorded, base: reference });
  return limit !== null && value > limit ? (from ?? "record") : null;
};

test("two branches that each add a little pass one after the other, and one that adds much does not", () => {
  expect(fails(1_009_000, 1_000_000)).toBeNull();
  expect(fails(1_018_000, 1_009_000)).toBeNull();
  expect(fails(1_018_000, 1_000_000)).toBe("base");
});

test("the record bounds what all branches add up to, for the one that adds to it alone", () => {
  expect(fails(1_101_000, 1_099_000)).toBe("record");
  expect(fails(1_101_000, 1_101_000)).toBeNull();
  expect(fails(1_100_500, 1_101_000)).toBeNull();
  expect(fails(1_101_000)).toBe("record");
  expect(fails(1_099_000)).toBeNull();
});
