import { describe, expect, test } from "bun:test";
import { Try } from "./decorators";

const warnings: string[] = [];
const logger = { warn: (message: string) => warnings.push(message) };

const failing = async function (this: unknown) {
  throw new Error("boom");
};

describe("Try", () => {
  test("wraps a method through the legacy (target, key, descriptor) call", async () => {
    warnings.length = 0;
    const descriptor: PropertyDescriptor = { value: failing };
    const returned = Try()({}, "load", descriptor);
    expect(returned).toBe(descriptor);
    expect(await (descriptor.value as () => Promise<unknown>).call({ logger })).toBeUndefined();
    expect(warnings).toEqual(["load action error return: Error: boom"]);
  });

  test("wraps a method through the standard (method, context) call", async () => {
    warnings.length = 0;
    const context = { kind: "method", name: "load" } as unknown as ClassMethodDecoratorContext;
    const wrapped = Try()(failing, context);
    expect(wrapped).not.toBe(failing);
    expect(await wrapped.call({ logger })).toBeUndefined();
    expect(warnings).toEqual(["load action error return: Error: boom"]);
  });
});
