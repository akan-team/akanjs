import { afterEach, describe, expect, test } from "bun:test";
import { ListenerDrain } from "./listenerDrain";

const servers: Bun.Server<unknown>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

type Handler = (path: string) => Response | Promise<Response>;

const serve = (handler: Handler, port: number | undefined = 0) => {
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: (req) => handler(new URL(req.url).pathname),
  });
  servers.push(server);
  return server;
};

const streamOf = (chunks: string[], end = true) =>
  new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(new TextEncoder().encode(chunk));
          await Bun.sleep(40);
        }
        if (end) controller.close();
      },
    }),
  );

const read = async (origin: URL, path: string) =>
  await fetch(new URL(path, origin)).then(
    async (res) => await res.text(),
    () => "refused",
  );

describe("ListenerDrain", () => {
  test("finishes the answers it owes, streamed ones too, and takes no new request", async () => {
    const server = serve(async (path) => {
      if (path === "/stream") return streamOf(["a", "b", "c"]);
      await Bun.sleep(100);
      return new Response("slow");
    });
    const origin = new URL(server.url);
    const owed = [read(origin, "/slow"), read(origin, "/stream")];
    await Bun.sleep(20);
    const drained = ListenerDrain.run(server, { budgetMs: 2_000 });
    expect(await read(origin, "/new")).toBe("refused");
    expect(await drained).toBe(0);
    expect(await Promise.all(owed)).toEqual(["slow", "abc"]);
  });

  test("lets a page under way call its own server over the port that closed", async () => {
    const handler: Handler = async (path) => {
      if (path === "/data") return new Response("data");
      await Bun.sleep(60);
      return new Response(`page with ${await read(origin, "/data")}`);
    };
    const server = serve(handler);
    const origin = new URL(server.url);
    const page = read(origin, "/page");
    await Bun.sleep(20);
    await ListenerDrain.run(server, { budgetMs: 2_000, reopen: (port) => serve(handler, port) });
    expect(await page).toBe("page with data");
    expect(await read(origin, "/data")).toBe("refused");
  });

  test("finishes what a proxy on the same machine sent over the reopened port", async () => {
    const handler: Handler = async (path) => {
      await Bun.sleep(path === "/late" ? 150 : 60);
      return new Response(path);
    };
    const server = serve(handler);
    const origin = new URL(server.url);
    const first = read(origin, "/first");
    await Bun.sleep(20);
    const drained = ListenerDrain.run(server, { budgetMs: 2_000, reopen: (port) => serve(handler, port) });
    const late = read(origin, "/late");
    expect(await drained).toBe(0);
    expect([await first, await late]).toEqual(["/first", "/late"]);
  });

  test("ends with its budget, and says how many it leaves unanswered", async () => {
    const server = serve(async () => {
      await Bun.sleep(5_000);
      return new Response("late");
    });
    void read(server.url, "/late");
    await Bun.sleep(20);
    const since = performance.now();
    expect(await ListenerDrain.run(server, { budgetMs: 100 })).toBe(1);
    expect(performance.now() - since).toBeLessThan(1_000);
  });

  test("does not wait for an answer that has no end of its own", async () => {
    const server = serve(() => streamOf(["line"], false));
    void read(server.url, "/logs").catch(() => undefined);
    await Bun.sleep(20);
    const since = performance.now();
    expect(await ListenerDrain.run(server, { budgetMs: 2_000, endless: () => 1 })).toBe(0);
    expect(performance.now() - since).toBeLessThan(500);
  });
});
