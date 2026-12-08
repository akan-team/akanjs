import { describe, expect, test } from "bun:test";
import { Transaction, Try } from "./decorators";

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

describe("Transaction", () => {
  test("runs the method inside the instance's transaction in both modes", async () => {
    const calls: string[] = [];
    const database = {
      transaction: async <T>(fn: () => Promise<T>) => {
        calls.push("begin");
        return await fn();
      },
    };
    const method = async function (this: unknown) {
      calls.push("body");
      return 7;
    };
    const descriptor: PropertyDescriptor = { value: method };
    Transaction()({}, "save", descriptor);
    expect(await (descriptor.value as () => Promise<number>).call({ database })).toBe(7);
    const context = { kind: "method", name: "save" } as unknown as ClassMethodDecoratorContext;
    expect(await Transaction()(method, context).call({ database })).toBe(7);
    expect(calls).toEqual(["begin", "body", "begin", "body"]);
  });
});
