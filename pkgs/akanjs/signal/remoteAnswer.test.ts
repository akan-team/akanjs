import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import net from "node:net";
import { getApiPrefix, Int } from "akanjs/base";
import { Err } from "akanjs/dictionary";
import { Public } from "akanjs/signal";
import { type WireClient, wireServerOf } from "./wireServer.fixture";

let far: WireClient;
const { server, open } = wireServerOf("testRemoteAnswer", {
  endpoints: ({ mutation, query }) => ({
    pay: mutation(Int, { guards: [Public] })
      .body("won", Int)
      .exec((won) => won),
    relayPay: mutation(Int, { guards: [Public] })
      .body("won", Int)
      .exec(async (won) => (await far.pay?.(won)) as number),
    throwsStatus: query(Int, { guards: [Public] })
      .param("status", Int)
      .exec((status) => {
        throw Err.fromJSON({ error: "base.error.requestFailed", statusCode: status });
      }),
  }),
});

const closers: (() => unknown)[] = [];
/** A remote that writes `answer`, head and body, and hangs up. */
const remoteOf = async (answer: string) => {
  const remote = net.createServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", () => {
      socket.write(answer);
      setTimeout(() => socket.destroy(), 20);
    });
  });
  await new Promise<void>((resolve) => remote.listen(0, "127.0.0.1", resolve));
  closers.push(() => remote.close());
  far = open().clone({ origin: `http://127.0.0.1:${(remote.address() as net.AddressInfo).port}/api` });
};
const relayed = async () => {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/relayPay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ won: 5000 }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

beforeAll(async () => await server.init());
afterAll(async () => await server.terminate());
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

describe("a server whose own remote answers something odd", () => {
  const page = "<html>We will be back soon</html>";
  const pageHead = `connection: close\r\ncontent-type: text/html\r\ncontent-length: ${page.length}\r\n\r\n`;
  const answers: [string, number, string][] = [
    ["a page in place of the answer", 200, `HTTP/1.1 200 OK\r\n${pageHead}${page}`],
    ["an answer without a body", 204, "HTTP/1.1 204 No Content\r\nconnection: close\r\n\r\n"],
    ["half of an answer", 200, `HTTP/1.1 200 OK\r\n${pageHead.replace(/\d+/, "200")}{"id":"1`],
  ];

  test.each(answers)("fails its own call at %s, and the page's call rejects", async (_name, status, answer) => {
    await remoteOf(answer);
    const { status: own, body } = await relayed();
    expect(own).toBe(502);
    expect(body).toMatchObject({ error: "base.error.unexpectedResponse", statusCode: 502, data: { status } });
    await expect(open().relayPay?.(5000)).rejects.toMatchObject({
      error: "base.error.unexpectedResponse",
      statusCode: 502,
      data: { status },
    });
  });

  test("keeps the status of a remote that failed", async () => {
    await remoteOf(`HTTP/1.1 500 Internal Server Error\r\n${pageHead}${page}`);
    expect(await relayed()).toMatchObject({ status: 500, body: { data: { status: 500 } } });
  });

  test("never answers an error with a status that says it went well", async () => {
    for (const status of [200, 204, 302, 700])
      await expect(open().throwsStatus?.(status)).rejects.toMatchObject({ statusCode: 500 });
    await expect(open().throwsStatus?.(409)).rejects.toMatchObject({ statusCode: 409 });
  });
});
