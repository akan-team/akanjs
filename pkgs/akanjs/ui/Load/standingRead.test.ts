import { afterEach, beforeEach, expect, test } from "bun:test";
import { StandingRead } from "./standingRead";

const unheard: unknown[] = [];
const hear = (reason: unknown) => void unheard.push(reason);

beforeEach(() => {
  unheard.length = 0;
  process.on("unhandledRejection", hear);
});
afterEach(() => {
  process.off("unhandledRejection", hear);
});

const refusedRead = () => {
  const refusal = new Error("refused");
  const read = Promise.reject<number>(refusal);
  read.catch(() => undefined);
  return { read, refusal };
};
const turnOfLoop = () => new Promise((resolve) => setImmediate(resolve));

test("a refused read nobody waits for, as its drawing was dropped, is no unhandled rejection", async () => {
  const { read } = refusedRead();
  void new StandingRead<number>().of(read, null);
  await turnOfLoop();
  await turnOfLoop();
  expect(unheard).toEqual([]);
});

test("whoever waits for a refused read still gets the refusal, also when they come late", async () => {
  const { read, refusal } = refusedRead();
  const standing = new StandingRead<number>().of(read, null);
  await turnOfLoop();
  expect(
    await Promise.resolve(standing).then(
      () => null,
      (error: unknown) => error,
    ),
  ).toBe(refusal);
});
