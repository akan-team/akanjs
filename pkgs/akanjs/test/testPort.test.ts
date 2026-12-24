import { describe, expect, test } from "bun:test";
import { TestPort } from "./testPort";

const hold = (port: number) => Bun.serve({ port, hostname: "0.0.0.0", fetch: () => new Response("held") });

describe("TestPort", () => {
  test("keeps clear of the ports a system hands to outgoing connections", () => {
    expect(TestPort.of(1)).toBeGreaterThan(1024);
    expect(TestPort.of(999)).toBeLessThan(30_000);
  });

  test("moves past a port another process holds, and says the same port for as long as the process lives", async () => {
    const workerId = 300;
    const held = hold(24_080 + workerId);
    try {
      const port = TestPort.of(workerId);
      expect(port).toBe(25_080 + workerId);
      const server = hold(port);
      expect(TestPort.of(workerId)).toBe(port);
      await server.stop(true);
    } finally {
      await held.stop(true);
    }
    expect(TestPort.of(workerId)).toBe(25_080 + workerId);
  });
});
