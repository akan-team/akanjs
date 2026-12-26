import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import net from "node:net";
import { Int } from "akanjs/base";
import { Err } from "akanjs/dictionary";
import { SessionCookie } from "akanjs/fetch";
import { Public } from "akanjs/signal";
import { namesCaller } from "../fetch/client/requestScope";
import { wireServerOf } from "./wireServer.fixture";

let runs = 0;
const { server, open } = wireServerOf("testAnonymousRetry", {
  endpoints: ({ mutation, query }) => ({
    checkout: mutation(Int, { guards: [Public] })
      .body("won", Int)
      .exec((won) => {
        runs += 1;
        return won;
      }),
    reserve: mutation(Int, { guards: [Public] })
      .body("won", Int)
      .exec((won) => {
        runs += 1;
        return won;
      }),
    price: query(Int, { guards: [Public] }).exec(() => {
      runs += 1;
      return 5;
    }),
  }),
});

let cuts = 0;
//? Hands the server each request whole, and drops the next `cuts` answers on their way back.
const line = net.createServer((page) => {
  const app = net.connect(Number(process.env.PORT), "127.0.0.1");
  const end = () => {
    page.destroy();
    app.destroy();
  };
  page.on("error", end).on("close", end).pipe(app);
  app
    .on("error", end)
    .on("close", end)
    .on("data", (data) => (cuts-- > 0 ? end() : page.write(data)));
});

beforeAll(async () => {
  await server.init();
  await new Promise<void>((resolve) => line.listen(0, "127.0.0.1", resolve));
});
afterAll(async () => {
  line.close();
  await server.terminate();
});
beforeEach(() => {
  runs = 0;
  cuts = 1;
});

const over = (jwt?: string) =>
  open({ origin: `http://127.0.0.1:${(line.address() as net.AddressInfo).port}/api`, jwt });
const retry = { min: 1, jitter: 0 };

describe("a retried call whose first answer was lost", () => {
  test("is sent once for a caller the server cannot name", async () => {
    await expect(over().checkout?.(3, { retry })).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    expect(runs).toBe(1);
    cuts = 1;
    await expect(over().checkout?.(3, { retry, idempotencyKey: "order-1" })).rejects.toBeDefined();
    expect(runs).toBe(2);
    cuts = 1;
    await expect(over().clone({ retry, connect: false }).checkout?.(3)).rejects.toBeDefined();
    expect(runs).toBe(3);
  });

  test("runs once when an app sends it again itself under one random UUID, and says that it was done", async () => {
    const idempotencyKey = crypto.randomUUID();
    const again = async () => await over().checkout?.(3, { idempotencyKey });
    await expect(again()).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    const refusal: unknown = await again().catch((error: unknown) => error);
    expect(Err.is(refusal, "base.error.alreadyDone")).toBe(true);
    expect(runs).toBe(1);
    expect(await over().reserve?.(3, { idempotencyKey })).toBe(3);
    expect(runs).toBe(2);
  });

  test("answers what its one run answered for a caller with a token", async () => {
    expect(await over("me").checkout?.(3, { retry })).toBe(3);
    expect(runs).toBe(1);
  });

  test("counts a page's HttpOnly session, by its readable twin, and only toward its own server", () => {
    const page = globalThis as { document?: { cookie: string } };
    const before = page.document;
    try {
      page.document = { cookie: `theme=dark; ${SessionCookie.claimsKey()}=e30.e30` };
      expect([namesCaller({}, true), namesCaller({}, false)]).toEqual([true, false]);
      page.document = { cookie: "theme=dark" };
      expect([namesCaller({}, true), namesCaller({ Authorization: "Bearer me" }, false)]).toEqual([false, true]);
    } finally {
      page.document = before;
    }
  });

  test("is sent once through a clone for another server, which never sees the session of the page", async () => {
    const page = globalThis as { document?: { cookie: string } };
    const before = page.document;
    page.document = { cookie: `${SessionCookie.claimsKey()}=e30.e30` };
    try {
      await expect(over().checkout?.(3, { retry })).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
      expect(runs).toBe(1);
    } finally {
      page.document = before;
    }
  });

  test("is sent again when it only reads", async () => {
    expect(await over().price?.({ retry })).toBe(5);
    expect(runs).toBe(2);
  });
});
