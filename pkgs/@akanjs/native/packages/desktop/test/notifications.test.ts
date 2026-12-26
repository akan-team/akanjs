import { expect, spyOn, test } from "bun:test";
import { createNotificationPermission } from "../src/notifications.ts";
import type { DesktopContext } from "../src/plugin.ts";

test("one prompt is open for the whole app: another plugin sees a prompt and gets the same answer", async () => {
  const app = { id: "dev.test", name: "Test", version: "1.0.0" };
  const asked: string[] = [];
  let status = 0;
  const opened = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<number>();
  const shell = async (op: string) => {
    asked.push(op);
    if (op !== "notify.request") return { status };
    //? As macOS does: denied for as long as the prompt is open.
    status = 1;
    opened.resolve();
    status = await answered.promise;
    return { status };
  };
  const contextOf = () => ({ app, shell, appDataDir: "/data" }) as unknown as DesktopContext;
  const [push, local] = [contextOf(), contextOf()];
  const pushPermission = createNotificationPermission("push");
  const localPermission = createNotificationPermission("local-notifications");
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const first = pushPermission.request(push);
    await opened.promise;
    expect(await localPermission.check(local)).toBe("prompt");
    const second = localPermission.request(local);
    answered.resolve(2);
    expect(await Promise.all([first, second])).toEqual(["granted", "granted"]);
    expect(asked.filter((op) => op === "notify.request")).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
