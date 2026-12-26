import "../test/registerDom";
import { afterAll, beforeAll, describe, expect, jest, test } from "bun:test";
import { CsrWalker } from "./csrWalk.fixture";
import { foundWalks } from "./csrWalkFound.fixture";

let walker: CsrWalker;
beforeAll(async () => {
  walker = await CsrWalker.load();
});
afterAll(async () => {
  await walker.close();
  jest.useRealTimers();
});

describe("the page stack in a walk that once went wrong", () => {
  test.each(Object.entries(foundWalks))("%s", async (_, walk) => {
    expect(await walker.faultOf(walk)).toBeNull();
  });
});
