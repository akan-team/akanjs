import { describe, expect, test } from "bun:test";
import {
  base64ToBytes,
  bytesToBase64,
  checkBase64,
  checkFlag,
  checkObject,
  choice,
  invalidArgs,
  isBase64,
  protectLeadingBom,
} from "../src/args.ts";
import { isStrictBase64 } from "../src/kernel.ts";

const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as { code?: string }).code;
  }
};

const GOOD = ["", "AA==", "AAA=", "AAAA", "AA", "AAA", "+/+/"];
const BAD = ["A", "AAAAA", "AA=", "A===", "====", "AA AA", "AA\n", " AAAA", "-_-_", "AA==AA", "AAAA===", "é"];

describe("shared argument checks", () => {
  test("base64 is strict: standard alphabet, padding optional, no whitespace", () => {
    for (const ok of GOOD) {
      expect(isBase64(ok)).toBe(true);
      expect(codeOf(() => checkBase64(ok))).toBeNull();
    }
    for (const bad of BAD) {
      expect(isBase64(bad)).toBe(false);
      expect(codeOf(() => checkBase64(bad))).toBe("INVALID_ARGS");
      expect(codeOf(() => base64ToBytes(bad))).toBe("INVALID_ARGS");
    }
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(base64ToBytes("AAE")).toEqual(new Uint8Array([0, 1]));
    expect(base64ToBytes("AA")).toEqual(new Uint8Array([0]));
  });

  test("the update envelope's base64 is the same rule in whole groups", () => {
    for (const s of [...GOOD, ...BAD]) expect(isStrictBase64(s)).toBe(isBase64(s) && s.length % 4 === 0);
  });

  test("bytesToBase64 encodes more than one chunk without the native encoder", () => {
    const bytes = Uint8Array.from({ length: 0x8000 * 2 + 3 }, (_, i) => i % 256);
    const encoded = bytesToBase64(Object.assign(bytes.slice(), { toBase64: undefined }));
    expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
  });

  test("objects, flags and choices", () => {
    expect(invalidArgs("x").code).toBe("INVALID_ARGS");
    expect(checkObject({ a: 1 })).toEqual({ a: 1 });
    for (const bad of [null, undefined, [], "x", 1]) expect(codeOf(() => checkObject(bad))).toBe("INVALID_ARGS");
    expect(() => checkObject(null, "params")).toThrow("params must be an object");
    expect(checkFlag(undefined, "f")).toBe(false);
    expect(checkFlag(null, "f")).toBe(false);
    expect(checkFlag(true, "f")).toBe(true);
    expect(() => checkFlag("yes", "multiple")).toThrow("multiple must be a boolean");
    expect(choice(undefined, ["a", "b"] as const, "a", "x")).toBe("a");
    expect(choice("b", ["a", "b"] as const, "a", "x")).toBe("b");
    expect(() => choice("c", ["a", "b"] as const, "a", "style")).toThrow("style must be one of a, b");
  });

  test("text starting with a byte order mark goes as base64 to iOS only", () => {
    const text = { data: "\uFEFFhi", encoding: "utf8" };
    expect(protectLeadingBom(text, "ios")).toEqual({
      data: bytesToBase64(new TextEncoder().encode("\uFEFFhi")),
      encoding: "base64",
    });
    expect(protectLeadingBom(text, "android")).toBe(text);
    const plain = { data: "hi" };
    expect(protectLeadingBom(plain, "ios")).toBe(plain);
    const binary = { data: "\uFEFF", encoding: "base64" };
    expect(protectLeadingBom(binary, "ios")).toBe(binary);
  });
});
