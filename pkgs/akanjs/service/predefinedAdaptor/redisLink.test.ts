import { afterEach, describe, expect, test } from "bun:test";
import type { EventEmitter } from "node:events";
import { createServer, type Server } from "node:net";
import path from "node:path";
import { Redis } from "ioredis";
import { TestFolders } from "../../test/testFolders";
import { until } from "../../test/until";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { BullQueue } from "./queue.adaptor";
import { RedisLink } from "./redisLink";
import { WebSocketRedisAdaptor } from "./websocket.adaptor";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const refusedFor = async (client: Redis) => {
  const refusal = await RedisLink.open(client).catch((error: unknown) => error);
  expect(DatabaseUnavailableError.is(refusal, "databaseUnreachable")).toBe(true);
  return refusal as Error;
};
const closed = (host: string) => new Redis(`redis://${host}:1`, { lazyConnect: true });

describe("a Redis that cannot be reached at the start", () => {
  test.skipIf(process.platform === "win32")("is named by its socket, where it is reached over one", async () => {
    const { dir, remove } = TestFolders.make("akan-redis-link");
    const socket = path.join(dir, "redis.sock");
    const { message } = await refusedFor(new Redis(socket, { lazyConnect: true }));

    expect(message).toStartWith(`Redis cannot be reached at ${socket}. `);
    await remove();
  });

  test("is not dialed again behind the refusal, and leaves no listener on the client", async () => {
    let dialed = 0;
    const server = createServer((socket) => {
      dialed += 1;
      socket.destroy();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const client = new Redis(port, "127.0.0.1", { lazyConnect: true, retryStrategy: () => 10 });
    await refusedFor(client);
    const dials = dialed;
    await Bun.sleep(200);

    expect(dialed).toBe(dials);
    expect(client.listenerCount("error")).toBe(0);
  });

  test("is told the same by the sockets' own two connections", async () => {
    const [publisher, subscriber] = [closed("127.0.0.1"), closed("127.0.0.1")];
    const adaptor = Object.assign(new WebSocketRedisAdaptor(), {
      serverId: "a",
      channelPrefix: "app:",
      publisher,
      subscriber,
      logger: { verbose: () => undefined, warn: () => undefined, error: () => undefined },
    });
    const refusal = await adaptor.onInit().catch((error: unknown) => error);
    for (const client of [publisher, subscriber]) client.disconnect();

    expect(DatabaseUnavailableError.is(refusal, "databaseUnreachable")).toBe(true);
    expect((refusal as Error).message).toStartWith("Redis cannot be reached at 127.0.0.1:1. Check REDIS_URI");
  });

  test("says why in the sockets' own warning too, where the name has several addresses", async () => {
    const [publisher, subscriber] = [closed("127.0.0.1"), closed("127.0.0.1")];
    const warned: string[] = [];
    const adaptor = Object.assign(new WebSocketRedisAdaptor(), {
      serverId: "a",
      channelPrefix: "app:",
      publisher,
      subscriber,
      logger: { verbose: () => undefined, warn: (text: string) => void warned.push(text), error: () => undefined },
    });
    await adaptor.onInit().catch(() => undefined);
    for (const client of [publisher, subscriber]) client.disconnect();
    const none = ["connect ECONNREFUSED ::1:1", "connect ECONNREFUSED 127.0.0.1:1", "connect ECONNREFUSED 127.0.0.1:1"];
    publisher.emit("error", new AggregateError(none.map((text) => new Error(text))));

    expect(warned.at(-1)).toBe("Publisher error: connect ECONNREFUSED ::1:1, connect ECONNREFUSED 127.0.0.1:1");
  });

  test("says why in a queue's warning too", async () => {
    const redis = new Redis("redis://127.0.0.1:1", { lazyConnect: true, retryStrategy: () => null });
    const warned: string[] = [];
    const logger = { warn: (text: string) => void warned.push(text) };
    const queue = Object.assign(new BullQueue(), { redis, prefix: "app", logger });
    await queue.onInit();
    const none = ["connect ECONNREFUSED ::1:1", "connect ECONNREFUSED 127.0.0.1:1"].map((text) => new Error(text));
    const mail = queue.getQueue("mail") as unknown as EventEmitter;
    await until(() => redis.status === "end");
    mail.emit("error", new AggregateError(none));

    expect(warned).toContain("Queue mail error: connect ECONNREFUSED ::1:1, connect ECONNREFUSED 127.0.0.1:1");
    await queue.onDestroy();
  });

  test("says why, also where the name has an address of each family", async () => {
    const { message, cause } = await refusedFor(closed("localhost"));

    expect(message).toMatch(/lets this server in: \S/);
    expect(message).toEndWith(`lets this server in: ${cause}`);
  });
});
