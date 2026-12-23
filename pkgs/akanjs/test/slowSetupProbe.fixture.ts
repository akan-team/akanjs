import { beforeAll, expect, test } from "bun:test";

beforeAll(async () => {
  await Bun.sleep(400);
});

test("probe ran", () => {
  expect(true).toBe(true);
});
