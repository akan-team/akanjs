import { afterEach, describe, expect, test } from "bun:test";
import { LeavingNotice } from "./leavingNotice";
import { ListenerDrain } from "./listenerDrain";

const servers: Bun.Server<unknown>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
  delete process.env.AKAN_STOP_NOTICE_MS;
});

type Fetch = (req: Request) => Response | Promise<Response>;
const serve = (fetch: Fetch) => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  servers.push(server);
  const announce = (notice: LeavingNotice) => server.reload({ fetch: notice.handler(fetch) });
  return { server, announce };
};

//? In a process of its own: callers on the server's loop would send nothing while it works out an answer.
//? One that asks over `promptMs` after its last answer was made, on a clock both processes read, counts as nothing: the
//? machine gave it no time, and a server cannot know of a caller that connected and has sent no byte yet.
const promptMs = 15;
const callers = `
  import net from "node:net";
  const port = Number(process.argv[1]);
  let isOver = false;
  process.stdin.once("end", () => (isOver = true)).resume();
  let answered = 0, cut = 0;
  const once = (answeredAt) => new Promise((resolve) => {
    let got = "", askedAt = 0;
    const socket = net.connect(port, "127.0.0.1", () => {
      askedAt = Date.now();
      socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
    });
    socket.on("data", (chunk) => {
      got += chunk;
      if (got.endsWith("ok")) socket.destroy();
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      const at = Number(/(\\d+)ok$/.exec(got)?.[1] ?? 0);
      if (at) answered += 1;
      else if (askedAt && askedAt - answeredAt <= ${promptMs}) cut += 1;
      resolve(at || answeredAt);
    });
  });
  await Promise.all(Array.from({ length: 24 }, async () => {
    for (let at = 0; !isOver; await Bun.sleep(1)) at = await once(at);
  }));
  console.log(JSON.stringify({ answered, cut }));
`;

describe("LeavingNotice", () => {
  test("a stop in the middle of a busy server's requests leaves none without an answer", async () => {
    let asked = 0;
    //? A turn later: the connections that came together are all taken before the first of them is worked for.
    const { server, announce } = serve(async () => {
      asked += 1;
      await new Promise((resolve) => setImmediate(resolve));
      const until = performance.now() + 1;
      while (performance.now() < until);
      return new Response(`${Date.now()}ok`);
    });
    const client = Bun.spawn([process.execPath, "-e", callers, String(server.port)], { stdin: "pipe", stdout: "pipe" });
    process.env.AKAN_STOP_NOTICE_MS = "500";
    while (asked < 100) await Bun.sleep(10);
    expect(await ListenerDrain.run(server, { budgetMs: 10_000, announce })).toBe(0);
    server.stop(true);
    client.stdin.end();
    const { answered, cut } = (await new Response(client.stdout).json()) as { answered: number; cut: number };
    expect(answered).toBeGreaterThan(100);
    expect(cut).toBe(0);
  }, 15_000);

  test("the port closes after the last of the callers that are coming back, and their answers wait for it", async () => {
    const notice = new LeavingNotice(0);
    const handle = notice.handler(async () => new Response());
    const order: string[] = [];
    const stopping = notice.stopUnread(() => order.push("closed"));
    const answers: Promise<unknown>[] = [];
    for (let caller = 0; caller < 5; caller++) {
      const since = performance.now();
      while (performance.now() - since < 4) await new Promise((resolve) => setImmediate(resolve));
      order.push("asked");
      answers.push(handle().then(() => order.push("answered")));
    }
    await stopping;
    await Promise.all(answers);
    expect(order).toEqual([...Array(5).fill("asked"), "closed", ...Array(5).fill("answered")]);
  });

  test("callers that never pause together keep the port open for a moment only", async () => {
    const notice = new LeavingNotice(0);
    const handle = notice.handler(() => new Response());
    let isClosed = false;
    const stopping = notice.stopUnread(() => {
      isClosed = true;
    });
    const since = performance.now();
    while (!isClosed && performance.now() - since < 15_000) {
      void handle();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await stopping;
    expect(performance.now() - since).toBeLessThan(10_000);
  }, 20_000);

  test("closes each connection with its answer, whatever kind of route gave it", async () => {
    const notice = new LeavingNotice(0);
    const routes = notice.routes({
      "/plain": () => new Response("plain"),
      "/fixed": new Response("fixed", { status: 203 }),
      "/method": { POST: async () => Response.json({ ok: true }) },
    });
    const server = Bun.serve({ port: 0, routes, fetch: () => new Response("none", { status: 404 }) });
    servers.push(server);
    const ask = async (path: string, method = "GET") => {
      const res = await fetch(new URL(path, server.url), { method });
      return [res.status, res.headers.get("connection"), await res.text()];
    };
    expect(await ask("/plain")).toEqual([200, "close", "plain"]);
    expect(await ask("/fixed")).toEqual([203, "close", "fixed"]);
    expect(await ask("/fixed")).toEqual([203, "close", "fixed"]);
    expect(await ask("/method", "POST")).toEqual([200, "close", '{"ok":true}']);
  });

  test("lasts while requests come, up to its time, and ends a second after the last one", async () => {
    const lasted = async (forMs: number, requests: number) => {
      const notice = new LeavingNotice(forMs);
      const handle = notice.handler(() => new Response());
      const since = performance.now();
      let [asked, askedAt] = [0, since];
      const asking = setInterval(() => {
        if (asked === requests) return;
        asked += 1;
        askedAt = performance.now();
        void handle();
      }, 50);
      await notice.given();
      clearInterval(asking);
      const now = performance.now();
      return { asked, ms: now - since, quietMs: now - askedAt };
    };
    const [quiet, busy] = await Promise.all([lasted(15_000, 6), lasted(1_500, Number.POSITIVE_INFINITY)]);
    expect(quiet.asked).toBeGreaterThan(0);
    expect(quiet.quietMs).toBeGreaterThanOrEqual(LeavingNotice.quietMs);
    expect(quiet.ms).toBeLessThan(10_000);
    expect(busy.ms).toBeGreaterThanOrEqual(1_500);
  }, 20_000);

  test("takes its time from the environment, within half of what a stop has for answers", () => {
    expect(LeavingNotice.msOf(15_000, {})).toBe(3_000);
    expect(LeavingNotice.msOf(500, {})).toBe(250);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "0" })).toBe(0);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "5000" })).toBe(5_000);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "60000" })).toBe(7_500);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "soon" })).toBe(3_000);
  });
});
