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

/** Sends the first chunk at once and the others after `rest`; without it the answer has no end. */
const streamOf = ([first = "", ...others]: string[], rest?: Promise<void>) =>
  new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (chunk: string) => controller.enqueue(new TextEncoder().encode(chunk));
        send(first);
        if (!rest) return;
        await rest;
        for (const chunk of others) {
          send(chunk);
          await Bun.sleep(1);
        }
        controller.close();
      },
    }),
  );

const read = async (origin: URL, path: string) =>
  await fetch(new URL(path, origin)).then(
    async (res) => await res.text().catch(() => "cut"),
    () => "refused",
  );

//? A request still on its way is not owed yet, and a drain that owes nothing leaves the port to the stop after it.
const owing = async (server: Bun.Server<unknown>, answers: number) => {
  while (server.pendingRequests < answers) await Bun.sleep(1);
};

describe("ListenerDrain", () => {
  test("finishes the answers it owes, streamed ones too, and takes no new request", async () => {
    const turnedAway = Promise.withResolvers<void>();
    const server = serve(async (path) => {
      if (path === "/stream") return streamOf(["a", "b", "c"], turnedAway.promise);
      await turnedAway.promise;
      return new Response("slow");
    });
    const origin = new URL(server.url);
    const owed = [read(origin, "/slow"), read(origin, "/stream")];
    await owing(server, 2);
    const drained = ListenerDrain.run(server, { budgetMs: 10_000 });
    expect(await read(origin, "/new")).toBe("refused");
    turnedAway.resolve();
    expect(await drained).toBe(0);
    expect(await Promise.all(owed)).toEqual(["slow", "abc"]);
  });

  test("lets a page under way call its own server over the port that closed", async () => {
    const reopened = Promise.withResolvers<void>();
    const handler: Handler = async (path) => {
      if (path === "/data") return new Response("data");
      await reopened.promise;
      return new Response(`page with ${await read(origin, "/data")}`);
    };
    const server = serve(handler);
    const origin = new URL(server.url);
    const page = read(origin, "/page");
    await owing(server, 1);
    const reopen = (port: number | undefined) => {
      const own = serve(handler, port);
      reopened.resolve();
      return own;
    };
    expect(await ListenerDrain.run(server, { budgetMs: 10_000, reopen })).toBe(0);
    expect(await page).toBe("page with data");
    expect(await read(origin, "/data")).toBe("refused");
  });

  test("finishes what a proxy on the same machine sent over the reopened port", async () => {
    const lateAsked = Promise.withResolvers<void>();
    const handler: Handler = async (path) => {
      if (path === "/first") await lateAsked.promise;
      else {
        lateAsked.resolve();
        await Bun.sleep(90);
      }
      return new Response(path);
    };
    const server = serve(handler);
    const origin = new URL(server.url);
    const first = read(origin, "/first");
    await owing(server, 1);
    const drained = ListenerDrain.run(server, { budgetMs: 10_000, reopen: (port) => serve(handler, port) });
    const late = read(origin, "/late");
    expect(await drained).toBe(0);
    expect([await first, await late]).toEqual(["/first", "/late"]);
  });

  test("ends with its budget, and says how many it leaves unanswered", async () => {
    const server = serve(async () => {
      await Bun.sleep(60_000);
      return new Response("late");
    });
    void read(server.url, "/late");
    await owing(server, 1);
    const since = performance.now();
    expect(await ListenerDrain.run(server, { budgetMs: 100 })).toBe(1);
    expect(performance.now() - since).toBeLessThan(10_000);
  });

  test("does not wait for an answer that has no end of its own", async () => {
    const server = serve(() => streamOf(["line"]));
    void read(server.url, "/logs");
    await owing(server, 1);
    const since = performance.now();
    expect(await ListenerDrain.run(server, { budgetMs: 20_000, endless: () => 1 })).toBe(0);
    expect(performance.now() - since).toBeLessThan(10_000);
  });
});
