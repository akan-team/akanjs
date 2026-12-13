import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AkanNativeConfig } from "../src/api.ts";
import { sha, treeParts } from "../src/lib/fingerprint.ts";
import { writeAppPayload } from "../src/lib/payload.ts";
import { prepare } from "../src/lib/prepare.ts";
import { projectFromConfig } from "../src/lib/project.ts";
import { usesUpdates } from "../src/lib/updates.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-payload-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("app payload", () => {
  test("the web app goes under app/, the boot data into its own folder", async () => {
    const dir = join(root, "android");
    mkdirSync(join(dir, "web", "assets"), { recursive: true });
    writeFileSync(join(dir, "web", "index.html"), "<!doctype html><html><head></head><body>hi</body></html>");
    writeFileSync(join(dir, "web", "assets", "a.js"), "1");
    const config: AkanNativeConfig = {
      app: { id: "com.akanjs.payloadtest", name: "Payload Test", version: "1.0.0" },
      web: { dir: "web" },
    };
    const outDir = join(dir, "out");
    mkdirSync(outDir, { recursive: true });
    const options = {
      mode: "production",
      profile: "release",
      skipWebBuild: true,
      outDir,
      api: true,
      envFiles: false,
    } as const;
    const ctx = await prepare(projectFromConfig(config, dir), "android", options);
    const assets = join(dir, "assets");
    writeAppPayload(ctx, "android", { root: assets, data: join(assets, "akan-native") });
    expect(readFileSync(join(assets, "app", "index.html"), "utf8")).toBe(ctx.html);
    expect(readFileSync(join(assets, "app", "assets", "a.js"), "utf8")).toBe("1");
    expect(JSON.parse(readFileSync(join(assets, "akan-native", "boot.json"), "utf8")).platform).toBe("android");
    expect(JSON.parse(readFileSync(join(assets, "akan-native", "env.runtime.json"), "utf8"))).toEqual(ctx.env);
    expect(existsSync(join(assets, "akan-native", "updates.json"))).toBe(false);
    expect(existsSync(join(assets, "boot.json"))).toBe(false);
  });

  test("updates are on with an updates config or the updates plugin", () => {
    const plugin = (id: string) => ({ plugin: { manifest: { id } } });
    expect(usesUpdates({ updates: null }, [])).toBe(false);
    expect(usesUpdates({ updates: null }, [plugin("camera")])).toBe(false);
    expect(usesUpdates({ updates: null }, [plugin("updates")])).toBe(true);
  });
});

describe("fingerprints", () => {
  test("a tree's paths and contents, sorted, with skipped paths left out", () => {
    const dir = join(root, "tree");
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "target", "debug"), { recursive: true });
    writeFileSync(join(dir, "b.txt"), "b");
    writeFileSync(join(dir, "src", "a.rs"), "a");
    writeFileSync(join(dir, "target", "debug", "x"), "x");
    const text = (parts: (string | Uint8Array)[]) =>
      parts.map((p) => (typeof p === "string" ? p : new TextDecoder().decode(p)));
    expect(text(treeParts(dir, "", ["target"]))).toEqual(["b.txt", "b", "src/a.rs", "a"]);
    expect(text(treeParts(dir))).toContain("target/debug/x");
    expect(sha(["a", new TextEncoder().encode("b")])).toBe(sha(["ab"]));
  });
});
