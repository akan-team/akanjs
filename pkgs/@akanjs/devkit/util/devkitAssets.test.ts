import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { devkitAssetDir } from "./devkitAssets";

describe("devkitAssetDir", () => {
  test("finds the templates and guidelines devkit ships at its root", () => {
    const devkitDir = path.resolve(import.meta.dir, "..");
    expect(devkitAssetDir("templates")).toBe(path.join(devkitDir, "templates"));
    expect(devkitAssetDir("guidelines")).toBe(path.join(devkitDir, "guidelines"));
    expect(existsSync(path.join(devkitAssetDir("templates"), "workspaceRoot"))).toBe(true);
    expect(existsSync(path.join(devkitAssetDir("guidelines"), "conventions", "core.md"))).toBe(true);
  });
});
