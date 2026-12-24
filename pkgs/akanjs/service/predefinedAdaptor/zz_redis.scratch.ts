import { Redis } from "ioredis";
import { TcpProxy } from "../../test/tcpProxy";
import { RedisCache } from "./cache.adaptor";
import { RedisPulse } from "./redisPulse";
const url = new URL(process.env.AKAN_TEST_REDIS_URL!);
const proxy = await TcpProxy.open({ host: url.hostname, port: Number(url.port) });
const client = new Redis(proxy.urlOf(url.toString()), { lazyConnect: true }); client.on("error", () => 0);
RedisPulse.keep(client); await client.connect();
const cache = new RedisCache(); Object.assign(cache, { redis: client, keyPrefix: "ak-db:", logger: { warn: console.info, verbose() {}, error() {}, debug() {} } });
await cache.set("t", "a", "x"); await Bun.sleep(1000); proxy.strand(); const from = performance.now();
let last = ""; for (;;) { const code = await cache.get("t", "a").then(() => "ok", (e: any) => e.code); if (code !== last) { console.info(code, Math.round(performance.now() - from), "ms"); last = code; } if (code === "ok") break; await Bun.sleep(50); }
process.exit(0);
