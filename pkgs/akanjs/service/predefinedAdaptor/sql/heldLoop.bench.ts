import { ConformanceEnv } from "../../../test/conformance";
import { heldConstant, heldDatabase, heldSchema } from "./members/memberModel.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

const rows = 5000;
const idOf = (idx: number) => `3${(idx % rows).toString(16).padStart(23, "0")}`;
const held = (idx: number) => ({
  org: idOf(idx % 20),
  owner: idOf(idx % 300),
  members: [idOf(idx % 300)],
  tags: ["one", "two"],
  nums: [idx % 7],
  parts: [],
  status: "open",
  rank: 0,
});
const at = (times: number[], share: number) => times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0;
const spread = (times: number[]) => {
  times.sort((a, b) => a - b);
  return `p50 ${at(times, 0.5).toFixed(2).padStart(7)}  p99 ${at(times, 0.99).toFixed(2).padStart(8)}  max ${at(times, 1).toFixed(1).padStart(7)} ms`;
};

const serve = async () => {
  const driver = await ConformanceEnv.openSqlDriver("sqlite");
  const store = new SqlDocumentStore(driver.database, heldConstant, heldDatabase, heldSchema(), driver.dialect);
  await store.ensure();
  await store.importRows(
    Array.from({ length: rows }, (_, idx) => ({
      id: idOf(idx),
      createdAt: idx,
      updatedAt: idx,
      removedAt: null,
      _doc: { ...held(idx), title: "a line of a post ".repeat(20) },
    })),
  );
  let next = 0;
  const jobs: Record<string, (times: number) => Promise<unknown>> = {
    reads: async (times) => {
      for (let idx = 0; idx < times; idx++) await store.pickById(idOf(next++));
    },
    together: async (times) => await Promise.all(Array.from({ length: times }, () => store.pickById(idOf(next++)))),
    creates: async (times) => {
      for (let idx = 0; idx < times; idx++) await store.create(held(idx));
    },
    saves: async (times) => {
      for (let idx = 0; idx < times; idx++) await store.update(idOf(idx), { rank: next++ });
    },
    transactions: async (times) => {
      for (let idx = 0; idx < times; idx++)
        await driver.database.transaction(async () => await store.update(idOf(idx), { rank: next++ }));
    },
    transaction: async (times) => await driver.database.transaction(async () => await jobs.saves(times)),
    list: async (times) => {
      for (let idx = 0; idx < times; idx++) await store.find({}, { limit: 5000 });
    },
  };
  let last = performance.now();
  let longest = 0;
  setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 1);
  const server = Bun.serve({
    port: 0,
    idleTimeout: 120,
    fetch: async (request) => {
      const [, name = "", times = "0"] = new URL(request.url).pathname.split("/");
      if (name === "standstill") {
        const was = longest;
        longest = 0;
        return Response.json(was);
      }
      const startedAt = performance.now();
      await jobs[name]?.(Number(times));
      return Response.json(performance.now() - startedAt);
    },
  });
  //? The channel closes however the measuring process ends, a kill included, and no signal comes with that.
  process.once("disconnect", async () => {
    await server.stop(true);
    await driver.close();
    process.exit();
  });
  process.send?.(server.url.href);
};

const measure = async (url: string) => {
  const ask = async (path: string) => {
    const askedAt = performance.now();
    await (await fetch(`${url}${path}`)).text();
    return performance.now() - askedAt;
  };
  const standstill = async () => Number(await (await fetch(`${url}standstill`)).text());
  const load = async (path: string, callers: number, ms: number) => {
    const times: number[] = [];
    const until = performance.now() + ms;
    await Promise.all(
      Array.from({ length: callers }, async () => {
        while (performance.now() < until) times.push(await ask(path));
      }),
    );
    return (
      `${path} x${callers}`.padEnd(30) + `${((times.length / ms) * 1000).toFixed(0).padStart(6)}/s  ${spread(times)}`
    );
  };
  const beside = async (path: string, callers: number, tiny = "tiny") => {
    await standstill();
    const times: number[] = [];
    let isDone = false;
    const watching = Array.from({ length: 4 }, async () => {
      while (!isDone) {
        times.push(await ask(tiny));
        await Bun.sleep(2);
      }
    });
    await Bun.sleep(20);
    const took = await Promise.all(Array.from({ length: callers }, () => ask(path)));
    isDone = true;
    await Promise.all(watching);
    return (
      `${tiny} beside ${path} x${callers}`.padEnd(40) +
      `${spread(times)}  standstill ${(await standstill()).toFixed(0).padStart(5)} ms  took ${Math.max(...took).toFixed(0)} ms`
    );
  };
  await load("reads/10", 16, 1500);
  await load("creates/1", 16, 500);
  const orders = ["tiny/0", "reads/1", "reads/3", "reads/10", "saves/1"] as const;
  for (const callers of [1, 64]) for (const path of orders) console.info(await load(path, callers, 2000));
  if (process.argv[2] === "ordinary") return;
  for (const [path, callers] of [
    ["reads/20", 60],
    ["reads/20000", 1],
    ["reads/1000", 60],
    ["together/2000", 1],
    ["together/2000", 10],
    ["creates/20000", 1],
    ["saves/10000", 1],
    ["transactions/10000", 1],
    ["transaction/10000", 1],
    ["list/10", 1],
  ] as const)
    console.info(await beside(path, callers));
  for (const [path, callers] of [
    ["reads/1000", 60],
    ["transaction/10000", 1],
  ] as const)
    console.info(await beside(path, callers, "reads/1"));
};

if (process.argv[2] === "serve") await serve();
else {
  const ready = Promise.withResolvers<string>();
  const server = Bun.spawn([process.execPath, import.meta.path, "serve"], {
    stdio: ["ignore", "inherit", "inherit"],
    ipc: (url) => ready.resolve(url as string),
  });
  await measure(await ready.promise);
  server.disconnect();
  await server.exited;
}
