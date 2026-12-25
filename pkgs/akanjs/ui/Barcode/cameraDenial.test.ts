import { afterAll, beforeEach, expect, mock, test } from "bun:test";

const app = { isNative: true, kept: new Map<string, string>() };
mock.module("akanjs/client", () => ({
  isNativeApp: () => app.isNative,
  storage: {
    getItem: async (key: string) => app.kept.get(key) ?? null,
    setItem: async (key: string, value: string) => void app.kept.set(key, value),
    removeItem: async (key: string) => void app.kept.delete(key),
  },
}));
const { forgetCameraDenial, isDeniedAgain } = await import("./cameraDenial");

beforeEach(() => {
  app.isNative = true;
  app.kept.clear();
});
afterAll(() => {
  mock.restore();
});

test("an app offers its Settings from the second denial on, not right after the first", async () => {
  expect([await isDeniedAgain(), await isDeniedAgain()]).toEqual([false, true]);
});

test("a camera allowed in between starts over", async () => {
  await isDeniedAgain();
  await forgetCameraDenial();
  expect(await isDeniedAgain()).toBe(false);
});

test("a browser keeps nothing and offers nothing", async () => {
  app.isNative = false;
  expect([await isDeniedAgain(), await isDeniedAgain()]).toEqual([false, false]);
  expect(app.kept.size).toBe(0);
});
