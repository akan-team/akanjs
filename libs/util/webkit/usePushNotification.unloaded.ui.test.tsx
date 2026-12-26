import { expect, mock, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { mount } from "akanjs/test/ui";
import { usePushNotification } from "./usePushNotification";

const warnings: string[] = [];
spyOn(Logger, "warn").mockImplementation((message: string) => {
  warnings.push(message);
});
mock.module("akanjs/client/native/push", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

test("turns push off in a shell whose native push plugin does not load, and says so", async () => {
  Object.assign(globalThis, { __AKAN_NATIVE__: { platform: "ios" } });
  const drawn: { push?: ReturnType<typeof usePushNotification> } = {};
  const Probe = () => {
    drawn.push = usePushNotification();
    return null;
  };
  await mount(<Probe />);
  const { push } = drawn;
  if (!push) throw new Error("the hook was not drawn");

  expect(await push.isSupported()).toBe(false);
  expect(await push.getPermission()).toBe("denied");
  expect(await push.register()).toBeUndefined();
  expect(await push.getToken()).toBeUndefined();
  push.onTokenChange(() => undefined)();
  expect(warnings[0]).toStartWith("The native push plugin did not load, so push is off on this page:");
  expect(warnings[0]).toContain("Failed to fetch dynamically imported module");
});
