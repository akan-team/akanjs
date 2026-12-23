import { afterEach, describe, expect, test } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import { getDefaultInjectRegistry, InjectInfo } from "../injectInfo";
import { RedisCache } from "./cache.adaptor";

const envKeys = [
  "REDIS_URI",
  "REDIS_HOST",
  "AKAN_PUBLIC_ENV",
  "AKAN_PUBLIC_OPERATION_MODE",
  "AKAN_PUBLIC_APP_NAME",
  "AKAN_PUBLIC_REPO_NAME",
  "AKAN_PUBLIC_SERVE_DOMAIN",
] as const;
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const useEnv = (env: Partial<Record<(typeof envKeys)[number], string>>) => {
  for (const key of envKeys) delete process.env[key];
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "probe",
    AKAN_PUBLIC_REPO_NAME: "repo",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    ...env,
  });
  resetEnvCache();
};

afterEach(() => {
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetEnvCache();
});

describe("RedisCache.resolveUrl", () => {
  test("[C-7] a deployed app without REDIS_URI refuses to boot instead of guessing a host", () => {
    useEnv({ AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_OPERATION_MODE: "cloud" });
    expect(() => RedisCache.resolveUrl()).toThrow("REDIS_URI");
  });

  test("REDIS_URI names the server wherever the app runs", () => {
    useEnv({
      AKAN_PUBLIC_ENV: "main",
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      REDIS_URI: "rediss://user:pw@cache:6380/2",
    });
    expect(RedisCache.resolveUrl()).toBe("rediss://user:pw@cache:6380/2");
  });

  test("local development falls back to localhost, and a tunnel names its own end", () => {
    useEnv({ AKAN_PUBLIC_ENV: "local" });
    expect(RedisCache.resolveUrl()).toBe("redis://localhost:6379");
    useEnv({ AKAN_PUBLIC_ENV: "debug", AKAN_PUBLIC_OPERATION_MODE: "local", REDIS_HOST: "localhost:40123" });
    expect(RedisCache.resolveUrl()).toBe("redis://localhost:40123");
  });
});

/** Speaks just enough of Redis's protocol for ioredis to be ready, and refuses writes on its first connection. */
const demotedRedis = () => {
  const sets: { connection: number; key: string }[] = [];
  let connections = 0;
  const server = Bun.listen<{ connection: number }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        connections += 1;
        socket.data = { connection: connections };
      },
      data(socket, bytes) {
        const [, ...commands] = bytes.toString().split(/^\*\d+\r\n/m);
        for (const command of commands) {
          const [name = "", key = ""] = command.split("\r\n").filter((_, idx) => idx % 2 === 1);
          if (name.toLowerCase() === "set") sets.push({ connection: socket.data.connection, key });
          if (name.toLowerCase() === "info") socket.write("$9\r\nloading:0\r\n");
          else if (name.toLowerCase() === "set" && socket.data.connection === 1)
            socket.write("-READONLY You can't write against a read only replica.\r\n");
          else socket.write("+OK\r\n");
        }
      },
    },
  });
  return { sets, url: `redis://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
};

describe("RedisCache after a failover", () => {
  test("a write its old primary refuses is sent again on a new connection", async () => {
    const redis = demotedRedis();
    useEnv({ AKAN_PUBLIC_ENV: "local", AKAN_PUBLIC_OPERATION_MODE: "local", REDIS_URI: redis.url });
    const cache = new RedisCache();
    try {
      await InjectInfo.resolveInjection(cache, RedisCache, getDefaultInjectRegistry(), {});
      await cache.set("session", "a", "x");
      expect(redis.sets.map(({ connection }) => connection)).toEqual([1, 2]);
    } finally {
      await cache.onDestroy();
      redis.stop();
    }
  });
});
