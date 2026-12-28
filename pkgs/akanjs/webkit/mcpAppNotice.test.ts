import { afterEach, beforeEach, expect, test } from "bun:test";
import { MCP_SCREEN_REFUSAL } from "../signal/mcp/mcpProtocol";
import { MCP_VIEW_REFUSAL, mcpAppNotice } from "./mcpAppNotice";

const keys = ["AKAN_PUBLIC_DEFAULT_LOCALE", "AKAN_PUBLIC_LOCALES"] as const;
const env = keys.map((key) => [key, process.env[key]] as const);
beforeEach(() => {
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "ko";
  process.env.AKAN_PUBLIC_LOCALES = "ko,en,ja";
});
afterEach(() => {
  for (const [key, value] of env)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
});

test("every reason a view has for showing no screen is told in the person's language", () => {
  for (const message of Object.values({ ...MCP_SCREEN_REFUSAL, ...MCP_VIEW_REFUSAL })) {
    expect(mcpAppNotice(message, "en")).toEqual({ text: message, lang: "en" });
    const korean = mcpAppNotice(message, "ko");
    expect(korean).toEqual({ text: expect.stringMatching(/^[가-힣 ]+\.$/), lang: "ko" });
    expect(mcpAppNotice(message, "ja")).toEqual(korean);
  }
  expect(mcpAppNotice("memoId must be an id.", "ko")).toEqual({ text: "memoId must be an id." });
});
