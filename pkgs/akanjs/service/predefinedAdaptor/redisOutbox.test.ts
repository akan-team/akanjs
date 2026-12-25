import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { WebSocketRedisAdaptor } from "./websocket.adaptor";

const held = 10_000;

class Publisher extends EventEmitter {
  readonly options = {};
  readonly taken: number[] = [];
  readonly waiting: (() => void)[] = [];
  failing = false;
  async connect() {}
  async subscribe() {
    return 1;
  }
  publish(_channel: string, message: Buffer) {
    const text = message.toString();
    const { n } = JSON.parse(text.slice(text.indexOf("{"))) as { n: number };
    return new Promise<number>((resolve, reject) => {
      this.waiting.push(() => {
        if (this.failing) return reject(new Error("connection lost"));
        this.taken.push(n);
        resolve(1);
      });
    });
  }
  async answer() {
    for (const settle of this.waiting.splice(0)) settle();
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  }
}

const open = async () => {
  const publisher = new Publisher();
  const warns: string[] = [];
  const adaptor = new WebSocketRedisAdaptor();
  const logger = { verbose: () => undefined, warn: (text: string) => warns.push(text), error: () => undefined };
  Object.assign(adaptor, { serverId: "a", channelPrefix: "", publisher, subscriber: new Publisher(), logger });
  await adaptor.onInit();
  const send = (from: number, to: number) => {
    for (let n = from; n <= to; n++) adaptor.publish("room", { n });
  };
  return { adaptor, publisher, warns, send };
};

describe("the publishes held back for a Redis that is away", () => {
  test("past the limit lose the oldest, one for each that comes", async () => {
    const { adaptor, publisher, warns, send } = await open();
    send(1, held + 2);
    expect(adaptor.bufferedCount).toBe(held);
    expect(warns).toEqual(["Buffer full, dropping oldest message", "Buffer full, dropping oldest message"]);
    publisher.emit("ready");
    await publisher.answer();
    expect([publisher.taken.length, publisher.taken[0], publisher.taken.at(-1)]).toEqual([held, 3, held + 2]);
    expect(adaptor.bufferedCount).toBe(0);
  });

  test("keep to the limit when a failed batch comes back over them, and lose the oldest of both", async () => {
    const { adaptor, publisher, warns, send } = await open();
    send(1, 5);
    publisher.emit("ready");
    send(6, held + 2);
    publisher.failing = true;
    publisher.emit("close");
    await publisher.answer();
    expect(adaptor.bufferedCount).toBe(held);
    expect(warns).toEqual([
      "Publisher disconnected, buffering messages...",
      "Buffer full, dropping the oldest 2 messages",
      `Flush failed, ${held} messages remain buffered`,
    ]);
    publisher.failing = false;
    publisher.emit("ready");
    await publisher.answer();
    expect([publisher.taken[0], publisher.taken.at(-1)]).toEqual([3, held + 2]);
  });
});
