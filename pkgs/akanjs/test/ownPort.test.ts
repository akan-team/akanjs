import { afterEach, describe, expect, test } from "bun:test";

const held: { stop: (isNow?: boolean) => unknown }[] = [];
afterEach(() => {
  for (const one of held.splice(0)) one.stop(true);
});

const holdOnLoopback = (port: number) => {
  try {
    held.push(Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("somebody else") }));
  } catch (error) {
    if ((error as { code?: unknown }).code !== "EADDRINUSE") throw error;
  }
};

describe("the port a test's server is given", () => {
  test("is held by nobody else on 127.0.0.1", async () => {
    const first = Bun.serve({ port: 0, fetch: () => new Response("first") });
    held.push(first);
    //? macOS hands ports out in a row.
    for (let next = 1; next <= 30; next++) holdOnLoopback(Number(first.port) + next);
    expect(held.length).toBeGreaterThan(10);
    for (let idx = 0; idx < 5; idx++) {
      const server = Bun.serve({ port: 0, fetch: () => new Response(`server ${idx}`) });
      held.push(server);
      const answer = await fetch(`http://127.0.0.1:${server.port}/`).then((res) => res.text());
      expect(answer).toBe(`server ${idx}`);
    }
  });
});
