import { describe, expect, test } from "bun:test";
import { ServerHold } from "./serverHold";

describe("ServerHold", () => {
  test("counts what is held and names each reason once", () => {
    const first = ServerHold.acquire("save");
    const second = ServerHold.acquire("save");
    const third = ServerHold.acquire("export");
    expect(ServerHold.count).toBe(3);
    expect(ServerHold.reasons).toEqual(["save", "export"]);
    first();
    first();
    expect(ServerHold.count).toBe(2);
    second();
    third();
    expect(ServerHold.count).toBe(0);
  });

  test("settles when the last hold is released, and reports a timeout as false", async () => {
    expect(await ServerHold.settled(10)).toBe(true);
    const release = ServerHold.acquire("save");
    expect(await ServerHold.settled(20)).toBe(false);
    const settled = ServerHold.settled(5_000);
    release();
    expect(await settled).toBe(true);
  });

  test("holds for as long as the work runs, a failing one included", async () => {
    const work = ServerHold.during("job", async () => {
      await Bun.sleep(10);
      throw new Error("failed");
    });
    expect(ServerHold.reasons).toEqual(["job"]);
    await expect(work).rejects.toThrow("failed");
    expect(ServerHold.count).toBe(0);
  });

  test("a stop does not wait for work that ends itself at a stop, which still counts as held", async () => {
    const releaseJob = ServerHold.acquire("queue:mail", { stopWaits: false });
    expect(ServerHold.count).toBe(1);
    expect(await ServerHold.settled(1_000)).toBe(true);
    const releaseSave = ServerHold.acquire("save");
    const settled = ServerHold.settled(1_000);
    releaseSave();
    expect(await settled).toBe(true);
    expect(ServerHold.reasons).toEqual(["queue:mail"]);
    releaseJob();
    expect(ServerHold.count).toBe(0);
  });
});
