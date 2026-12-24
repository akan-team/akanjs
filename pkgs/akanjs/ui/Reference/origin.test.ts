import { describe, expect, test } from "bun:test";
import { originText, ownerOf, ownerOrderOf } from "./origin";

describe("origin helpers", () => {
  test("puts the app ahead of the libs it builds on", () => {
    const origins = [["akanjs"], ["util"], ["shared"], ["shared", "shop"], ["genai"], ["shop"], undefined];
    expect(ownerOrderOf(origins)).toEqual(["shop", "genai", "shared", "util", "akanjs"]);
  });

  test("ranks an owner that only extends others ahead of what it extends", () => {
    expect(ownerOrderOf([["shared"], ["shared", "shop"]])).toEqual(["shop", "shared"]);
  });

  test("names the owner and what it extends", () => {
    expect(ownerOf(["shared", "shop"])).toBe("shop");
    expect(originText(["shared", "shop"]).en).toBe("shop (extends shared)");
    expect(originText(["shop"]).en).toBe("shop");
  });
});
