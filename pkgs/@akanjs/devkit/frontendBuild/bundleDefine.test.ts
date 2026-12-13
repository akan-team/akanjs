import { describe, expect, test } from "bun:test";
import { bundleDefine } from "./bundleDefine";

describe("bundleDefine", () => {
  test("spells the public env in one order whatever order the process holds it in", () => {
    const builder = bundleDefine({ AKAN_PUBLIC_Z: "1", AKAN_PUBLIC_A: "2" }, false, "ssr");
    const worker = bundleDefine({ AKAN_PUBLIC_A: "2", AKAN_PUBLIC_Z: "1" }, false, "ssr");
    expect(JSON.stringify(builder)).toBe(JSON.stringify(worker));
  });
});
