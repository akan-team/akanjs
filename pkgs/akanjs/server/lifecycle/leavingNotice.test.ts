import { afterEach, describe, expect, test } from "bun:test";
import { LeavingNotice } from "./leavingNotice";
import { ListenerDrain } from "./listenerDrain";

const servers: Bun.Server<unknown>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

type Fetch = (req: Request) => Response | Promise<Response>;
const serve = (fetch: Fetch) => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  servers.push(server);
  const announce = (notice: LeavingNotice) => server.reload({ fetch: notice.handler(fetch) });
  return { server, announce };
};

//? In a process of its own: callers on the server's loop would send nothing while it works out an answer.
const callers = `
  import net from "node:net";
  const [port, seconds] = process.argv.slice(1).map(Number);
  const until = Date.now() + seconds * 1000;
  let answered = 0, cut = 0;
  const once = () => new Promise((resolve) => {
    let got = "", sent = false;
    const socket = net.connect(port, "127.0.0.1", () => {
      sent = true;
      socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
    });
    socket.on("data", (chunk) => {
      got += chunk;
      if (got.endsWith("ok")) socket.destroy();
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (got.endsWith("ok")) answered += 1;
      else if (sent) cut += 1;
      resolve();
    });
  });
  await Promise.all(Array.from({ length: 24 }, async () => { while (Date.now() < until) { await once(); await Bun.sleep(1); } }));
  console.log(JSON.stringify({ answered, cut }));
`;

describe("LeavingNotice", () => {
  test("a stop in the middle of a busy server's requests leaves none without an answer", async () => {
    const { server, announce } = serve(() => {
      const until = performance.now() + 1;
      while (performance.now() < until);
      return new Response("ok");
    });
    const client = Bun.spawn([process.execPath, "-e", callers, String(server.port), "1.5"], { stdout: "pipe" });
    await Bun.sleep(500);
    expect(await ListenerDrain.run(server, { budgetMs: 1_000, announce })).toBe(0);
    server.stop(true);
    const { answered, cut } = (await new Response(client.stdout).json()) as { answered: number; cut: number };
    expect(answered).toBeGreaterThan(100);
    expect(cut).toBe(0);
  }, 15_000);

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
    const lasted = async (forMs: number, askUntilMs: number) => {
      const notice = new LeavingNotice(forMs);
      const handle = notice.handler(() => new Response());
      const since = performance.now();
      const asking = setInterval(() => {
        if (performance.now() - since < askUntilMs) void handle();
      }, 50);
      await notice.given();
      clearInterval(asking);
      return performance.now() - since;
    };
    const [quiet, busy] = await Promise.all([lasted(5_000, 300), lasted(1_500, 5_000)]);
    expect(quiet).toBeGreaterThan(1_100);
    expect(quiet).toBeLessThan(2_000);
    expect(busy).toBeGreaterThan(1_400);
    expect(busy).toBeLessThan(2_000);
  });

  test("takes its time from the environment, within half of what a stop has for answers", () => {
    expect(LeavingNotice.msOf(15_000, {})).toBe(3_000);
    expect(LeavingNotice.msOf(500, {})).toBe(250);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "0" })).toBe(0);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "5000" })).toBe(5_000);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "60000" })).toBe(7_500);
    expect(LeavingNotice.msOf(15_000, { AKAN_STOP_NOTICE_MS: "soon" })).toBe(3_000);
  });
});
