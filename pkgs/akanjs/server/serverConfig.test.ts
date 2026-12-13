import { afterEach, describe, expect, test } from "bun:test";
import { ServerConfig } from "./serverConfig";

const saved = { child: process.env.AKAN_CHILD_SOCKET, command: process.env.AKAN_COMMAND_TYPE };

afterEach(() => {
  for (const [key, value] of [
    ["AKAN_CHILD_SOCKET", saved.child],
    ["AKAN_COMMAND_TYPE", saved.command],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("the export flush budget at shutdown", () => {
  test("a gateway child gets what is left of the gateway's wait after the log close, never more than the cap", () => {
    process.env.AKAN_CHILD_SOCKET = "/tmp/akan-test.sock";
    process.env.AKAN_COMMAND_TYPE = "start";
    const now = Date.now();

    expect(ServerConfig.exportFlushBudgetMs(now, 1_500)).toBe(1_500);
    expect(ServerConfig.exportFlushBudgetMs(now - 3_000, 1_500)).toBeLessThanOrEqual(750);
    expect(ServerConfig.exportFlushBudgetMs(now - 3_000, 1_500)).toBeGreaterThan(700);
    expect(ServerConfig.exportFlushBudgetMs(now - 5_000, 1_500)).toBe(0);
  });

  test("a solo server, which no gateway waits on, keeps the cap", () => {
    delete process.env.AKAN_CHILD_SOCKET;
    process.env.AKAN_COMMAND_TYPE = "start";

    expect(ServerConfig.exportFlushBudgetMs(Date.now() - 3_000, 1_500)).toBe(1_500);
  });
});

describe("the MCP rate limit from the env", () => {
  afterEach(() => {
    delete process.env.AKAN_MCP_RATE_LIMIT;
    delete process.env.AKAN_MCP_CONCURRENT;
  });

  test("off, false and 0 disable it; a budget and an in-flight cap configure it", () => {
    for (const value of ["off", "OFF", "false", "0"]) {
      process.env.AKAN_MCP_RATE_LIMIT = value;
      expect(ServerConfig.mcpRateLimitFromEnv()).toEqual({ rateLimit: false });
    }
    process.env.AKAN_MCP_RATE_LIMIT = "60/30";
    process.env.AKAN_MCP_CONCURRENT = "0";
    expect(ServerConfig.mcpRateLimitFromEnv()).toEqual({ rateLimit: { calls: 60, windowMs: 30_000, concurrent: 0 } });
  });

  test("an unset or empty value leaves the defaults", () => {
    expect(ServerConfig.mcpRateLimitFromEnv()).toEqual({});
    process.env.AKAN_MCP_RATE_LIMIT = "";
    process.env.AKAN_MCP_CONCURRENT = " ";
    expect(ServerConfig.mcpRateLimitFromEnv()).toEqual({});
  });
});
