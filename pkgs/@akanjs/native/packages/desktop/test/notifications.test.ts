import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createNotificationPermission,
  forgetReminders,
  noticePicturesDir,
  pendingStorePath,
} from "../src/notifications.ts";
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

describe("the reminders of a version of the app that had local-notifications", () => {
  const appDataDir = mkdtempSync(join(tmpdir(), "akan-native-reminders-"));
  afterAll(() => rmSync(appDataDir, { recursive: true, force: true }));
  const store = pendingStorePath({ appDataDir });
  const left = JSON.stringify([{ id: 1, title: "Water the plants", at: 1, every: "day" }]);

  const start = async (platform: NodeJS.Platform, plugins: string[], fails = false) => {
    const asked: string[] = [];
    const shell = async (op: string) => {
      asked.push(`${op} ${readFileSync(store, "utf8")}`);
      if (fails) throw new Error("the app quit");
    };
    const app = { id: "dev.test", name: "Test", version: "1.0.0" };
    const logged = spyOn(console, "error").mockImplementation(() => {});
    await forgetReminders(
      { app, appDataDir, appLocalDataDir: appDataDir, shell },
      plugins.map((id) => ({ id })),
      platform,
    );
    expect(logged).toHaveBeenCalledTimes(fails ? 1 : 0);
    logged.mockRestore();
    return asked;
  };

  test("are taken back from Windows, by the next start where one ends too early", async () => {
    writeFileSync(store, left);
    expect(await start("win32", ["push"], true)).toEqual(["notify.restore []"]);
    expect(await start("win32", [])).toEqual(["notify.restore []"]);
    expect(existsSync(store)).toBe(false);
    expect(await start("win32", [])).toEqual([]);
  });

  test("are forgotten on Linux, which holds none itself, and their pictures with them", async () => {
    const pictures = noticePicturesDir({ appLocalDataDir: appDataDir });
    mkdirSync(pictures);
    writeFileSync(store, left);
    expect(await start("linux", ["push"])).toEqual([]);
    expect([store, pictures].map((path) => existsSync(path))).toEqual([false, false]);
  });

  test("stay in an app that still has it", async () => {
    writeFileSync(store, left);
    expect(await start("win32", ["push", "local-notifications"])).toEqual([]);
    expect(readFileSync(store, "utf8")).toBe(left);
  });
});
