import { afterEach, describe, expect, test } from "bun:test";
import { McpServerEnv } from "./mcpServerOption";

describe("the MCP rate limit from the env", () => {
  afterEach(() => {
    delete process.env.AKAN_MCP_RATE_LIMIT;
    delete process.env.AKAN_MCP_CONCURRENT;
  });

  test("off, false and 0 disable it; a budget and an in-flight cap configure it", () => {
    for (const value of ["off", "OFF", "false", "0"]) {
      process.env.AKAN_MCP_RATE_LIMIT = value;
      expect(McpServerEnv.rateLimit()).toEqual({ rateLimit: false });
    }
    process.env.AKAN_MCP_RATE_LIMIT = "60/30";
    process.env.AKAN_MCP_CONCURRENT = "0";
    expect(McpServerEnv.rateLimit()).toEqual({ rateLimit: { calls: 60, windowMs: 30_000, concurrent: 0 } });
  });

  test("an unset or empty value leaves the defaults", () => {
    expect(McpServerEnv.rateLimit()).toEqual({});
    process.env.AKAN_MCP_RATE_LIMIT = "";
    process.env.AKAN_MCP_CONCURRENT = " ";
    expect(McpServerEnv.rateLimit()).toEqual({});
  });
});
