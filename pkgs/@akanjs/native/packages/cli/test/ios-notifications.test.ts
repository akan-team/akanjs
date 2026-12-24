import { describe, expect, test } from "bun:test";
import type { ResolvedConfig } from "../src/lib/project.ts";
import type { ExtensionInput } from "../src/platforms/ios-extension.ts";
import {
  appSenderEntitlements,
  appSenderEntries,
  embedNotificationExtension,
} from "../src/platforms/ios-notifications.ts";

const config = (push?: ResolvedConfig["push"]) => ({ push }) as ResolvedConfig;
const input = (push?: ResolvedConfig["push"]) =>
  ({ ctx: { project: { config: config(push) } }, plugins: [] }) as unknown as ExtensionInput;

describe("push.ios.senderPhoto", () => {
  test("the app says it takes messages only when it is on", () => {
    expect(appSenderEntitlements(config({ ios: { senderPhoto: true } }))).toEqual({
      "com.apple.developer.usernotifications.communication": true,
    });
    expect(appSenderEntries(config({ ios: { senderPhoto: true } }))).toEqual({
      NSUserActivityTypes: ["INSendMessageIntent"],
    });
    for (const off of [undefined, {}, { ios: { senderPhoto: false } }]) {
      expect(appSenderEntitlements(config(off))).toEqual({});
      expect(appSenderEntries(config(off))).toEqual({});
    }
  });

  test("no extension without it, and an error names the plugin it needs", async () => {
    expect(await embedNotificationExtension(input())).toBeNull();
    await expect(embedNotificationExtension(input({ ios: { senderPhoto: true } }))).rejects.toThrow(
      "needs the push plugin",
    );
  });
});
