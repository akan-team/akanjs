import { describe, expect, test } from "bun:test";
import { KeyedQueue } from "./keyedQueue";
import { sleep } from "./sleep";

describe("KeyedQueue", () => {
  test("runs work of one key in call order without overlap", async () => {
    const queue = new KeyedQueue();
    const log: string[] = [];
    const work = (name: string, ms: number) => async () => {
      log.push(`start ${name}`);
      await sleep(ms);
      log.push(`end ${name}`);
    };
    await Promise.all([queue.run("a", work("1", 15)), queue.run("a", work("2", 1)), queue.run("a", work("3", 1))]);
    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2", "start 3", "end 3"]);
  });

  test("runs work of different keys concurrently", async () => {
    const queue = new KeyedQueue();
    const log: string[] = [];
    const work = (name: string) => async () => {
      log.push(`start ${name}`);
      await sleep(10);
      log.push(`end ${name}`);
    };
    await Promise.all([queue.run("a", work("a")), queue.run("b", work("b"))]);
    expect(log.slice(0, 2).sort()).toEqual(["start a", "start b"]);
  });

  test("rejects only the failed caller and still runs the next work", async () => {
    const queue = new KeyedQueue();
    const failed = queue.run("a", async () => {
      await sleep(1);
      throw new Error("boom");
    });
    const next = queue.run("a", async () => "ok");
    await expect(failed).rejects.toThrow("boom");
    expect(await next).toBe("ok");
  });

  test("forgets a key once its queue is idle", async () => {
    const queue = new KeyedQueue();
    expect(queue.size).toBe(0);
    const pending = Promise.all([queue.run("a", () => sleep(1)), queue.run("b", () => sleep(1))]);
    expect(queue.size).toBe(2);
    await pending;
    await sleep(0);
    expect(queue.size).toBe(0);
    await queue
      .run("a", async () => {
        throw new Error("boom");
      })
      .catch(() => undefined);
    await sleep(0);
    expect(queue.size).toBe(0);
  });

  test("returns the result of the work", async () => {
    const queue = new KeyedQueue();
    expect(await queue.run("a", async () => 42)).toBe(42);
  });
});
