import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { liveReadHeader } from "../common/websocketContract";
import { ConformanceEnv } from "../test/conformance";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";

// Test ids like [L-1] come from `local/database-modes/03-single-instance-assumptions.md`.

interface Instance {
  port: number;
  stop: () => Promise<void>;
}

interface Received {
  type: string;
  roomId?: string;
  requestRoomId?: string;
  subscribe?: boolean;
  current?: boolean;
  data?: { op?: string; id?: string };
}

const instanceEntry = path.join(import.meta.dir, "multiInstance.instance.ts");

const startInstance = async (logPath: string, env: Record<string, string>): Promise<Instance> => {
  const port = TestPort.next();
  const child = Bun.spawn(["bun", instanceEntry], {
    cwd: path.join(import.meta.dir, ".."),
    env: { ...ConformanceEnv.isolatedProcessEnv(), ...env, PORT: String(port) },
    // A pipe nobody drains fills up and stops the child mid-boot; a file does not.
    stdout: Bun.file(logPath),
    stderr: Bun.file(logPath),
  });
  const deadline = Date.now() + 45_000;
  while (
    !(
      await Bun.file(logPath)
        .text()
        .catch(() => "")
    ).includes("ready")
  ) {
    if (Date.now() > deadline || child.exitCode !== null)
      throw new Error(`instance on ${port} did not start:\n${(await Bun.file(logPath).text()).slice(-2000)}`);
    await Bun.sleep(100);
  }
  return {
    port,
    stop: async () => {
      child.kill();
      await child.exited;
    },
  };
};

const call = async (instance: Instance, route: string, body: object) => {
  const response = await fetch(`http://localhost:${instance.port}/api/crossItem/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${route} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as { id: string };
};

const readList = async (instance: Instance, category: string) => {
  const response = await fetch(`http://localhost:${instance.port}/api/crossItem/crossItemListInCategory/${category}`);
  if (!response.ok) throw new Error(`the list answered ${response.status}: ${await response.text()}`);
  return { rows: (await response.json()) as { id: string }[], cursor: response.headers.get(liveReadHeader) as string };
};

const subscribe = async (
  instance: Instance,
  key: string,
  args: unknown[],
  headers?: Record<string, string>,
  reads?: string[],
) => {
  const socket = new WebSocket(`ws://localhost:${instance.port}/api/ws`, { headers } as unknown as string[]);
  const received: Received[] = [];
  socket.addEventListener("message", (event) => received.push(JSON.parse(String(event.data)) as Received));
  const closed = new Promise<CloseEvent>((resolve) => socket.addEventListener("close", resolve));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  socket.send(JSON.stringify({ key, data: args, subscribe: true, ...(reads ? { reads } : {}) }));
  const next = async (type: string, timeoutMs = 5_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = received.findIndex((message) => message.type === type);
      if (found >= 0) return received.splice(found, 1)[0];
      await Bun.sleep(20);
    }
    return null;
  };
  while (!received.length) await Bun.sleep(20);
  const ack = received.shift() as Received;
  if (ack.type !== "sub" || !ack.subscribe) throw new Error(`${key} was not subscribed: ${JSON.stringify(ack)}`);
  return { ack, next, closed, close: () => socket.close() };
};

const modes = [
  ...(ConformanceEnv.has("multi-instance", "redis") ? (["multiple"] as const) : []),
  ...(ConformanceEnv.has("multi-instance", "redis") && ConformanceEnv.has("multi-instance", "postgres")
    ? (["cluster"] as const)
    : []),
];

for (const mode of modes)
  describe(`two instances of one app (${mode})`, () => {
    const instances: Instance[] = [];
    const cleanups: (() => Promise<void>)[] = [];
    let lateInstance: Parameters<typeof startInstance>;

    beforeAll(async () => {
      const { dir, remove } = await ConformanceEnv.tempDir("akan-multi-instance");
      cleanups.push(remove);
      const storage: Record<string, unknown> = {
        workspaceRoot: dir,
        solid: { filePath: path.join(dir, "solid.db") },
        database: { sqlite: { filePath: path.join(dir, "shared.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
      };
      if (mode === "cluster") {
        const { url, drop } = await ConformanceEnv.postgresSchema("akan_multi");
        cleanups.push(drop);
        storage.database = { postgres: { url } };
      }
      // A repository name of its own keeps these instances' Redis channel and keys apart from any other run's.
      const repoName = ConformanceEnv.uniqueName("multi").toLowerCase();
      const env = {
        AKAN_TEST_INSTANCE_ENV: JSON.stringify(storage),
        AKAN_PUBLIC_APP_NAME: "crossTest",
        AKAN_PUBLIC_REPO_NAME: repoName,
        AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
        AKAN_PUBLIC_ENV: "testing",
        AKAN_PUBLIC_OPERATION_MODE: "local",
        AKAN_DATABASE_MODE: mode,
        REDIS_URI: ConformanceEnv.url("redis") as string,
        SERVER_MODE: "all",
        NODE_ENV: "test",
      };
      // One after the other: the second finds the schema the first created, as a scaled-out deployment does.
      for (const name of ["a", "b"]) instances.push(await startInstance(path.join(dir, `${name}.log`), env));
      lateInstance = [path.join(dir, "late.log"), env];
      cleanups.push(async () => {
        const { Redis } = await import("ioredis");
        const redis = new Redis(ConformanceEnv.url("redis") as string);
        const keys = await redis.keys(`${repoName}:*`);
        if (keys.length) await redis.del(...keys);
        redis.disconnect();
      });
    }, 120_000);

    afterAll(async () => {
      for (const instance of instances.splice(0)) await instance.stop();
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });

    test("[L-1] a write on one instance reaches a live list held on another", async () => {
      const [holder, writer] = instances;
      const list = await subscribe(holder, "crossItemLiveInCategory", ["news"]);
      try {
        expect(list.ack.requestRoomId).toBe("crossItemLiveInCategory-news");
        const created = await call(writer, "createCrossItem", { data: { title: "Scoop", category: "news", score: 1 } });
        expect(await list.next("pub")).toMatchObject({
          roomId: list.ack.roomId,
          data: { op: "enter", id: created.id },
        });
        await call(writer, `updateCrossItem/${created.id}`, {
          data: { title: "Scoop", category: "sports", score: 1 },
        });
        expect(await list.next("pub")).toMatchObject({ data: { op: "leave", id: created.id } });
      } finally {
        list.close();
      }
    });

    test("[L-3] an instance tells whether a list another one read missed a write, whichever of them made it", async () => {
      const [reader, holder] = instances;
      const isCurrent = async (cursor: string, category = "weather") => {
        const list = await subscribe(holder, "crossItemLiveInCategory", [category], undefined, [cursor]);
        list.close();
        return list.ack.current;
      };
      //? Redis may bring the holder a write of the reader after its answer: the subscription hears of it then.
      const isTold = async (cursor: string, id: string) => {
        const list = await subscribe(holder, "crossItemLiveInCategory", ["weather"], undefined, [cursor]);
        const isHeard = list.ack.current === false || (await list.next("pub"))?.data?.id === id;
        list.close();
        return isHeard;
      };
      const create = (instance: Instance, category: string) =>
        call(instance, "createCrossItem", { data: { title: "Rain", category, score: 1 } });
      const idle = await readList(reader, "weather");
      expect(await isCurrent(idle.cursor)).toBe(true);
      for (const writer of [holder, reader]) {
        const before = await readList(reader, "weather");
        await create(writer, "traffic");
        expect(await isCurrent(before.cursor)).toBe(true);
        const { id } = await create(writer, "weather");
        expect(await isTold(before.cursor, id)).toBe(true);
        expect((await readList(reader, "weather")).rows.map((row) => row.id)).toContain(id);
        await call(writer, `updateCrossItem/${id}`, { data: { title: "Rain", category: "traffic", score: 1 } });
        const left = await readList(reader, "weather");
        expect(left.rows.map((row) => row.id)).not.toContain(id);
        //? The reader may answer before Redis hands it the write its rows already hold, which costs a refetch only.
        await Bun.sleep(100);
        expect(await isCurrent((await readList(reader, "weather")).cursor)).toBe(true);
      }
      expect(await isCurrent(idle.cursor)).toBe(false);
    });

    test("[L-4] a list read before an instance started is refetched on it, and one read since is not", async () => {
      const [reader] = instances;
      const before = await readList(reader, "harbor");
      const late = await startInstance(...lateInstance);
      try {
        const ask = async (cursor: string) => {
          const list = await subscribe(late, "crossItemLiveInCategory", ["harbor"], undefined, [cursor]);
          list.close();
          return list.ack.current;
        };
        expect(await ask(before.cursor)).toBe(false);
        await until(async () => await ask((await readList(reader, "harbor")).cursor));
      } finally {
        await late.stop();
      }
    });

    test.each([
      ["one call", ["news"]],
      ["the whole endpoint", null],
    ])("an answer being computed when another instance drops %s is kept for nobody else", async (scope, args) => {
      const [reader, writer] = instances;
      const category = args?.[0] ?? scope;
      const read = async (instance: Instance) => {
        const url = `http://localhost:${instance.port}/api/crossItem/crossSlowAnswer/${encodeURIComponent(category)}`;
        return (await (await fetch(url)).json()) as string;
      };
      const before = read(reader);
      await Bun.sleep(100);
      await call(writer, "dropCrossAnswer", { args });
      const after = await read(reader);
      expect(after).not.toBe(await before);
      expect(await read(reader)).toBe(after);
      expect(await read(writer)).toBe(after);
    });

    test("pages dropped on one instance are dropped on both, each of which starts with every page dropped", async () => {
      const dropped = async (instance: Instance) => {
        const answer = await fetch(`http://localhost:${instance.port}/api/crossItem/droppedCrossPages`);
        return ((await answer.json()) as string[]).map((drop) => JSON.parse(drop) as unknown);
      };
      const isOut: unknown = await call(instances[0], "dropCrossPages", { tag: "blog" });
      expect(isOut).toBe(true);
      const drops = [{}, { tags: ["blog"], paths: [] }];
      await until(async () => (await dropped(instances[1])).length === drops.length);
      expect(await Promise.all(instances.map(dropped))).toEqual([drops, drops]);
    });

    test("a session revoked on one instance closes its sockets on another, and leaves another session's open", async () => {
      const [holder, revoker] = instances;
      const bearerOf = (sid: string) => ({
        authorization: `Bearer header.${Buffer.from(JSON.stringify({ sid })).toString("base64url")}.signature`,
      });
      const revoked = await subscribe(holder, "crossItemLiveInCategory", ["politics"], bearerOf("s-revoked"));
      const kept = await subscribe(holder, "crossItemLiveInCategory", ["politics"], bearerOf("s-kept"));
      try {
        await call(revoker, "revokeCrossSession", { sid: "s-revoked" });
        const timeout = Bun.sleep(5_000).then(() => null);
        expect(await Promise.race([revoked.closed, timeout])).toMatchObject({
          code: 4401,
          reason: "credential revoked",
        });
        const created = await call(revoker, "createCrossItem", { data: { title: "Vote", category: "politics" } });
        expect(await kept.next("pub")).toMatchObject({ data: { op: "enter", id: created.id } });
      } finally {
        revoked.close();
        kept.close();
      }
    });
  });
