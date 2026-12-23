import { describe, expect, test } from "bun:test";
import { StallWatch } from "./stallWatch";

const busyFor = async (ms: number) => {
  for (const startAt = Date.now(); Date.now() - startAt < ms; await Bun.sleep(0))
    for (const turnAt = Date.now(); Date.now() - turnAt < 5;);
};

describe("StallWatch", () => {
  const limit = { ticks: 4, tickMs: 50 };

  test("ends a wait on work that stands still, and says what stood still", async () => {
    const never = new Promise<void>(() => undefined);
    await expect(StallWatch.over("The boot", never, limit)).rejects.toThrow("The boot stood still for 0.2 s");
  });

  test("takes a spike of a timer beside it for no progress", async () => {
    const never = new Promise<void>(() => undefined);
    const beside = setInterval(() => {
      for (const turnAt = Date.now(); Date.now() - turnAt < 5;);
    }, 100);
    try {
      await expect(StallWatch.over("The boot", never, { ticks: 10, tickMs: 50 })).rejects.toThrow("stood still");
    } finally {
      clearInterval(beside);
    }
  });

  test("lets work that is only slow go on past the limit", async () => {
    const slow = busyFor(600).then(() => "booted");
    expect(await StallWatch.over("The boot", slow, limit)).toBe("booted");
  });

  test("hands on the failure of the work itself", async () => {
    const failing = Bun.sleep(1).then(() => Promise.reject(new Error("port in use")));
    await expect(StallWatch.over("The boot", failing, limit)).rejects.toThrow("port in use");
  });
});
