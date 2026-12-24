import { afterEach, describe, expect, test } from "bun:test";
import type { InternalArgInfo } from "./endpointInfo";
import type { InternalArg } from "./internalArg";
import { InternalArgValues } from "./internalArgValues";
import type { SignalContext } from "./signalContext";

const context = {} as SignalContext;
const infoOf = (getArg: InternalArg["getArg"], nullable = false): InternalArgInfo<boolean> => {
  class Given implements InternalArg {
    getArg = getArg;
  }
  return { argRef: Given, option: { nullable } };
};
const outcomeOf = async (...infos: InternalArgInfo<boolean>[]) =>
  await InternalArgValues.resolve(context, infos).catch((error: Error) => error.message);

const unhandled: unknown[] = [];
const hear = (reason: unknown) => void unhandled.push(reason);
afterEach(() => {
  process.off("unhandledRejection", hear);
  unhandled.length = 0;
});

describe("InternalArgValues", () => {
  test("keeps the declared order, whichever is slower", async () => {
    const slow = infoOf(async () => await Bun.sleep(5).then(() => "slow"));
    expect(
      await outcomeOf(
        slow,
        infoOf(() => "quick"),
      ),
    ).toEqual(["slow", "quick"]);
  });

  test("refuses a required argument that resolves to nothing, at once or later", async () => {
    const refusal = "Internal Argument Given is required";
    expect(await outcomeOf(infoOf(() => null))).toBe(refusal);
    expect(await outcomeOf(infoOf(async () => await Promise.resolve(null)))).toBe(refusal);
    expect(await outcomeOf(infoOf(async () => await Promise.resolve(undefined)))).toBe(refusal);
    expect(
      await outcomeOf(
        infoOf(() => null, true),
        infoOf(async () => await Promise.resolve(undefined), true),
      ),
    ).toEqual([null, null]);
  });

  test("a refused argument starts none after it, and one before it that fails later is no unhandled error", async () => {
    process.on("unhandledRejection", hear);
    const started: string[] = [];
    const reading = infoOf(async () => {
      started.push("body");
      await Bun.sleep(1);
      throw new Error("The body could not be read");
    });
    const later = infoOf(() => {
      started.push("later");
      return "later";
    });
    expect(
      await outcomeOf(
        reading,
        infoOf(() => null),
        later,
      ),
    ).toBe("Internal Argument Given is required");
    await Bun.sleep(10);
    expect({ started, unhandled }).toEqual({ started: ["body"], unhandled: [] });
  });
});
