import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { SendOrder } from "./sendOrder";

const flushed = async () => {
  for (let hop = 0; hop < 10; hop += 1) await Promise.resolve();
};

describe("SendOrder", () => {
  let sent: unknown[];
  let order: SendOrder;
  const send = (value: unknown) => void sent.push(value);

  beforeEach(() => {
    jest.useFakeTimers();
    sent = [];
    order = new SendOrder();
  });
  afterEach(() => void jest.useRealTimers());

  test("sends a key's values in the order given, and settles each once it went out", async () => {
    const slow = Promise.withResolvers<string>();
    const first = order.send("a", slow.promise, send);
    const second = order.send("a", Promise.resolve("second"), send);
    await order.send("b", Promise.resolve("other"), send);
    expect(sent).toEqual(["other"]);
    slow.resolve("first");
    await Promise.all([first, second]);
    expect(sent).toEqual(["other", "first", "second"]);
  });

  test("a value that fails, or whose sending throws, rejects its own caller and lets the next go", async () => {
    const failing = Promise.withResolvers<string>();
    const calls = [
      order.send("a", failing.promise, send),
      order.send("a", Promise.resolve("refused"), () => {
        throw new Error("refused");
      }),
      order.send("a", Promise.resolve("last"), send),
    ];
    failing.reject(new Error("failed"));
    const results = await Promise.allSettled(calls);
    expect(results.map((result) => (result.status === "rejected" ? String(result.reason) : result.status))).toEqual([
      "Error: failed",
      "Error: refused",
      "fulfilled",
    ]);
    expect(sent).toEqual(["last"]);
  });

  test("those behind a value that never comes wait ten seconds from its start, not from their own", async () => {
    void order.send("a", new Promise(() => undefined), send, () => send("passed"));
    jest.advanceTimersByTime(9_000);
    const second = order.send("a", Promise.resolve("second"), send);
    void order.send("a", new Promise(() => undefined), send, () => send("passed too"));
    const fourth = order.send("a", Promise.resolve("fourth"), send);
    await flushed();
    expect(sent).toEqual([]);
    jest.advanceTimersByTime(1_000);
    await second;
    expect(sent).toEqual(["passed", "second"]);
    jest.advanceTimersByTime(9_000);
    await fourth;
    expect(sent).toEqual(["passed", "second", "passed too", "fourth"]);
  });

  test("a value the others went ahead of is dropped once told so, else sent late", async () => {
    const [dropped, late] = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
    const calls = [
      order.send("a", dropped.promise, send, () => send("passed")),
      order.send("b", late.promise, send),
      order.send("a", Promise.resolve("a2"), send),
      order.send("b", Promise.resolve("b2"), send),
    ];
    jest.advanceTimersByTime(10_000);
    await flushed();
    expect(sent.toSorted()).toEqual(["a2", "b2", "passed"]);
    dropped.resolve("dropped");
    late.resolve("late");
    await Promise.all(calls);
    expect(sent.slice(3)).toEqual(["late"]);
  });

  test("a slow value nobody waits behind is sent whenever it is ready", async () => {
    const slow = Promise.withResolvers<string>();
    const call = order.send("a", slow.promise, send, () => send("passed"));
    jest.advanceTimersByTime(60_000);
    slow.resolve("slow");
    await call;
    expect(sent).toEqual(["slow"]);
  });
});
