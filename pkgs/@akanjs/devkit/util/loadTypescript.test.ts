import { expect, test } from "bun:test";
import { loadTypescript } from "./loadTypescript";

test("loadTypescript resolves the compiler module once", async () => {
  const [first, second] = await Promise.all([loadTypescript(), loadTypescript()]);
  expect(first).toBe(second);
  expect(typeof first.createSourceFile).toBe("function");
  expect(loadTypescript()).toBe(loadTypescript());
});
