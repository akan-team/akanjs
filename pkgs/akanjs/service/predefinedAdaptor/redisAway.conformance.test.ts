import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Redis } from "ioredis";
import { ConformanceEnv } from "../../test/conformance";
import { TcpProxy } from "../../test/tcpProxy";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { RedisCache } from "./cache.adaptor";
import { BullQueue } from "./queue.adaptor";
import { RedisLink } from "./redisLink";
import { RedisPulse } from "./redisPulse";
import { WebSocketRedisAdaptor } from "./websocket.adaptor";

const quiet = { verbose: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };

const codeOf = async (call: Promise<unknown>) => {
  const began = performance.now();
  const code = await call.then(
    () => "answered",
    (error: unknown) => (DatabaseUnavailableError.is(error) ? error.code : String(error)),
  );
  return { code, ms: performance.now() - began };
};

const until = async (condition: () => boolean | Promise<boolean>, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await Bun.sleep(10);
  }
};

describe.skipIf(!ConformanceEnv.has("redis away", "redis"))("a Redis that is away", () => {
  const { patienceMs } = RedisLink;
  const { everyMs } = RedisPulse;
  let proxy: TcpProxy;
  let direct: Redis;
  let app: string;
  let closing: (() => Promise<void> | void)[];

  const connect = async () => {
    const { Redis } = await import("ioredis");
    const client = new Redis(proxy.urlOf(ConformanceEnv.url("redis") as string), { lazyConnect: true });
    client.on("error", () => undefined);
    closing.push(() => client.disconnect());
    RedisPulse.keep(client);
    await client.connect();
    return client;
  };
  const openCache = async () => {
    const cache = new RedisCache();
    Object.assign(cache, { redis: await connect(), keyPrefix: `${app}:`, logger: quiet });
    return cache;
  };

  beforeEach(async () => {
    const { Redis } = await import("ioredis");
    const url = new URL(ConformanceEnv.url("redis") as string);
    RedisLink.patienceMs = 300;
    app = ConformanceEnv.uniqueName("away");
    closing = [];
    direct = new Redis(url.toString());
    proxy = await TcpProxy.open({ host: url.hostname, port: Number(url.port || 6379) });
  });
  afterEach(async () => {
    Object.assign(RedisLink, { patienceMs });
    Object.assign(RedisPulse, { everyMs });
    proxy.thaw();
    for (const close of closing.reverse()) await close();
    const keys = await direct.keys(`${app}*`);
    if (keys.length) await direct.del(...keys);
    direct.disconnect();
    await proxy.close();
  });

  test("a call waits a moment, the next are refused at once, and nothing refused is written later", async () => {
    RedisLink.patienceMs = 1_000;
    const cache = await openCache();
    await proxy.refuse();
    await until(() => cache.getClient().status !== "ready");
    const first = await codeOf(cache.incr("t", "a"));
    expect(first.code).toBe("databaseUnreachable");
    expect(first.ms).toBeWithin(RedisLink.patienceMs * 0.8, RedisLink.patienceMs * 5);
    const next = await Promise.all([codeOf(cache.incr("t", "a")), codeOf(cache.get("t", "a"))]);
    expect(next.map(({ code }) => code)).toEqual(["databaseUnreachable", "databaseUnreachable"]);
    expect(Math.max(...next.map(({ ms }) => ms))).toBeLessThan(RedisLink.patienceMs / 2);
    await proxy.accept();
    await until(async () => (await codeOf(cache.get("t", "a"))).code === "answered");
    expect(await cache.get("t", "a")).toBeUndefined();
    expect(await cache.incr("t", "a")).toBe(1);
  });

  test("a connection that is back within the moment is waited for", async () => {
    const cache = await openCache();
    proxy.cut();
    await until(() => cache.getClient().status !== "ready");
    expect(await cache.incr("t", "a")).toBe(1);
  });

  test("a write that was sent and not answered is not called unwritten", async () => {
    RedisLink.patienceMs = 1_000;
    const cache = await openCache();
    proxy.freeze();
    const [written, read] = await Promise.all([codeOf(cache.set("t", "a", "x")), codeOf(cache.get("t", "a"))]);
    expect(written.code).toBe("databaseUnanswered");
    expect(read.code).toBe("databaseUnreachable");
    expect((await codeOf(cache.set("t", "b", "x"))).ms).toBeLessThan(RedisLink.patienceMs / 2);
    proxy.thaw();
    await until(async () => (await codeOf(cache.get("t", "a"))).code === "answered");
    expect([await cache.get<string>("t", "a"), await cache.get<string>("t", "b")]).toEqual(["x", undefined]);
  });

  test("an answer Redis gives as an error is passed on as it is", async () => {
    const cache = await openCache();
    await cache.set("t", "a", "word");
    expect((await codeOf(cache.incr("t", "a"))).code).toContain("not a number");
  });

  test("a job whose answer was lost with the connection is stored once", async () => {
    RedisLink.patienceMs = 5_000;
    const client = await connect();
    const queue = new BullQueue();
    Object.assign(queue, { redis: client, link: new RedisLink(client, quiet as never), prefix: app, logger: quiet });
    await queue.onInit();
    closing.push(() => queue.onDestroy());
    await queue.registerProcessQueue("mail", ["first"]);
    proxy.loseAnswers();
    const adding = queue.registerProcessQueue("mail", ["second"]);
    await until(async () => (await direct.llen(`${app}:mail:wait`)) === 2);
    proxy.cut();
    await adding;
    expect(await direct.llen(`${app}:mail:wait`)).toBe(2);
  });

  test("a connection gone without a word is replaced as soon as a call has waited, ahead of the pulse", async () => {
    const cache = await openCache();
    await cache.set("t", "a", "x");
    proxy.strand();
    const from = performance.now();
    expect((await codeOf(cache.get("t", "a"))).code).toBe("databaseUnreachable");
    await until(async () => (await codeOf(cache.get("t", "a"))).code === "answered", everyMs);
    expect(performance.now() - from).toBeLessThan(everyMs);
  });

  test("a Redis that hangs keeps its connection, which answers once it goes on", async () => {
    const cache = await openCache();
    const client = cache.getClient();
    let closed = 0;
    client.on("close", () => closed++);
    proxy.freeze();
    expect((await codeOf(cache.get("t", "a"))).code).toBe("databaseUnreachable");
    await Bun.sleep(RedisLink.patienceMs * 2);
    proxy.thaw();
    await until(async () => (await codeOf(cache.get("t", "a"))).code === "answered");
    expect(closed).toBe(0);
  });

  describe("gone without a word", () => {
    beforeEach(() => {
      RedisPulse.everyMs = 100;
    });

    test("the cache gets a new connection", async () => {
      const cache = await openCache();
      await cache.set("t", "a", "x");
      proxy.strand();
      await until(async () => (await codeOf(cache.get("t", "a"))).code === "answered");
      expect(await cache.get<string>("t", "a")).toBe("x");
    });

    test("a server hears the others again, and is told to read what it missed", async () => {
      const adaptor = new WebSocketRedisAdaptor();
      const client = await connect();
      Object.assign(adaptor, {
        serverId: "server-a",
        channelPrefix: `${app}:`,
        logger: quiet,
        publisher: client.duplicate({ lazyConnect: true }),
        subscriber: client.duplicate({ lazyConnect: true }),
      });
      await adaptor.onInit();
      closing.push(() => adaptor.onDestroy());
      const heard: unknown[] = [];
      const recovered: string[][] = [];
      adaptor.setEventHandler((_, data) => heard.push(data));
      adaptor.onRecovered((rooms) => recovered.push(rooms));
      await adaptor.joinRoom({ data: {} } as Bun.ServerWebSocket<unknown>, "room");
      proxy.strand();
      await until(() => recovered.length > 0);
      expect(recovered).toEqual([["room"]]);
      const { RedisEnvelope } = await import("./redisEnvelope");
      const channel = `${app}:ws:room:${Bun.hash.crc32("room") % 16_384}`;
      await direct.publish(channel, RedisEnvelope.pack("server-b", "json", "room", JSON.stringify({ n: 1 })));
      await until(() => heard.length > 0);
      expect(heard).toEqual([{ n: 1 }]);
    });

    test("a handshake Redis never answers is begun again", async () => {
      const cache = await openCache();
      proxy.freeze();
      proxy.cut();
      await until(() => cache.getClient().status === "connect");
      proxy.strand();
      await until(async () => (await codeOf(cache.get("t", "a"))).code === "answered");
    });
  });
});
