import { afterEach, describe, expect, test } from "bun:test";
import { createConnection } from "node:net";
import { configureTestEnv } from "../../test/testBaseEnv";
import { ApiRouter } from "./apiRouter";
import { ArrivingBody } from "./arrivingBody";

configureTestEnv();

const servers: Bun.Server<undefined>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

//? Bun looks for idle connections every 4 s: a limit of 8 s closes one 4 to 12 s after it was set.
const idleSeconds = 8;

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("http://localhost/x", { method: "POST", body, headers });

/** Sends `parts` one by one, `everyMs` apart, and tells how the connection ended. */
const send = (port: number, path: string, headers: string[], parts: string[], everyMs: number) =>
  new Promise<{ status: string | null; body: string; seconds: number }>((resolve) => {
    const startedAt = performance.now();
    let received = "";
    const socket = createConnection({ host: "127.0.0.1", port }, async () => {
      socket.write([`POST ${path} HTTP/1.1`, "Host: localhost", "Connection: close", ...headers, "", ""].join("\r\n"));
      for (const part of parts) {
        if (socket.destroyed) return;
        socket.write(part);
        await Bun.sleep(everyMs);
      }
    });
    socket.on("data", (chunk) => {
      received += chunk.toString("latin1");
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      const [head = "", body = ""] = received.split("\r\n\r\n");
      const status = /^HTTP\/1\.1 (\d{3})/.exec(head)?.[1] ?? null;
      resolve({ status, body, seconds: (performance.now() - startedAt) / 1000 });
    });
  });

describe("ArrivingBody", () => {
  test("is there for a request that carries a body, and for no other", () => {
    expect(ArrivingBody.of(new Request("http://localhost/x"))).toBeNull();
    expect(ArrivingBody.of(new Request("http://localhost/x", { method: "POST" }))).toBeNull();
    expect(ArrivingBody.of(post("", { "content-length": "0" }))).toBeNull();
    expect(ArrivingBody.of(post("{}"))).toBeInstanceOf(ArrivingBody);
  });

  test("hands out a small declared body as often as it is asked for, and a stream until its first part is read", async () => {
    const small = ArrivingBody.of(post("order", { "content-length": "5" }));
    const twice = [await small?.content(), await small?.content()] as ArrayBuffer[];
    expect(twice.map((bytes) => new TextDecoder().decode(bytes))).toEqual(["order", "order"]);
    expect(small?.isSpent).toBe(false);

    const large = ArrivingBody.of(post("order", { "content-length": String(1024 * 1024) }));
    const unread = (await large?.content()) as ReadableStream<Uint8Array>;
    await unread.cancel();
    expect(large?.isSpent).toBe(false);
    expect(await new Response(await large?.content()).text()).toBe("order");
    expect(large?.isSpent).toBe(true);
  });

  test("on a server: closes a caller who stops sending, and leaves one who sends slowly or waits for its answer", async () => {
    let handled = 0;
    const read = async (req: Request) => {
      handled += 1;
      try {
        return await req.text();
      } finally {
        handled -= 1;
      }
    };
    const routes = ApiRouter.buildRoutes({
      prefix: "/api",
      websocketPrefix: "/ws",
      routes: {
        "/text": { POST: async (req: Request) => new Response(`read ${(await read(req)).length}`) },
        "/form": {
          POST: async (req: Request) => {
            const form = await req.formData();
            return new Response(`${req.headers.get("x-kept")} ${(form.get("file") as File).size}`);
          },
        },
        "/cookie/:name": {
          POST: async (req: Bun.BunRequest<"/cookie/:name">) => {
            req.cookies.set(req.params.name, await req.text());
            return new Response(req.cookies.get("sent"));
          },
        },
        "/late": {
          POST: async (req: Request) => {
            const { length } = await req.text();
            await Bun.sleep(14_000);
            return new Response(`late ${length}`);
          },
        },
      } as never,
      renderEnvRoutes: {},
      upgradeAppWs: () => false,
      idleTimeout: idleSeconds,
    });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: idleSeconds, routes } as never);
    servers.push(server as unknown as Bun.Server<undefined>);
    const port = Number(server.port);
    const declared = (bytes: number) => [`Content-Length: ${bytes}`];
    const chunked = ["Transfer-Encoding: chunked"];
    const large = 256 * 1024;
    const form = new FormData();
    form.append("file", new File([new Uint8Array(large)], "a.bin"));

    const [half, halfLarge, halfChunked, slowLarge, slowChunked, late, upload] = await Promise.all([
      send(port, "/api/text", declared(100), ["{"], 0),
      send(port, "/api/text", declared(large), ["x".repeat(1000)], 0),
      send(port, "/api/text", chunked, ["1\r\nx\r\n"], 0),
      send(port, "/api/text", declared(large), Array(8).fill("x".repeat(large / 8)), 2_000),
      send(port, "/api/text", chunked, [...Array(8).fill("1\r\nx\r\n"), "0\r\n\r\n"], 2_000),
      send(port, "/api/late", declared(5), ["order"], 0),
      fetch(`http://127.0.0.1:${port}/api/form`, { method: "POST", body: form, headers: { "x-kept": "yes" } }),
    ]);

    for (const { status, seconds } of [half, halfLarge, halfChunked]) {
      expect(status).toBeNull();
      expect(seconds).toBeLessThan(13);
    }
    expect(handled).toBe(0);
    expect(slowLarge).toMatchObject({ status: "200", body: `read ${large}` });
    expect(slowChunked.status).toBe("200");
    expect(slowChunked.body).toBe("read 8");
    expect(late).toMatchObject({ status: "200", body: "late 5" });
    expect(await upload.text()).toBe(`yes ${large}`);
    const cookie = await fetch(`http://127.0.0.1:${port}/api/cookie/seen`, {
      method: "POST",
      body: "twice",
      headers: { cookie: "sent=once" },
    });
    expect([await cookie.text(), cookie.headers.get("set-cookie")]).toEqual([
      "once",
      "seen=twice; Path=/; SameSite=Lax",
    ]);
  }, 40_000);
});
