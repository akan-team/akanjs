import { beforeAll, describe, expect, mock, test } from "bun:test";

let account: Record<string, unknown> = {};

beforeAll(async () => {
  const client = await import("akanjs/client");
  mock.module("akanjs/client", () => ({ ...client, getAccount: () => account }));
});

describe("isAgentRender", () => {
  test("a page rendered under an MCP client's token or an app's runner token is an agent's", async () => {
    const { isAgentRender } = await import("./cookie");
    account = { self: { id: "u" }, aud: "https://koyo.example/mcp", client_id: "https://claude.ai/oauth/meta" };
    expect(isAgentRender()).toBe(true);
    account = { self: { id: "u" }, aud: ["https://koyo.example/mcp"] };
    expect(isAgentRender()).toBe(true);
    account = { self: { id: "u" }, client_id: "akan-runner" };
    expect(isAgentRender()).toBe(true);
  });

  test("a browser session, signed in or not, is a person's", async () => {
    const { isAgentRender } = await import("./cookie");
    account = { self: { id: "u" }, sid: "s" };
    expect(isAgentRender()).toBe(false);
    account = { appName: "koyo", environment: "testing" };
    expect(isAgentRender()).toBe(false);
    account = { self: { id: "u" }, aud: [], client_id: "" };
    expect(isAgentRender()).toBe(false);
  });
});
