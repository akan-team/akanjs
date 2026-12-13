import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { App } from "../command";
import { ARTIFACT_DIRNAME, BuildTarget } from "./buildTarget";

const appWith = (publicEnv: () => Record<string, string>) =>
  ({
    cwdPath: "/repo/apps/demo",
    dist: { cwdPath: "/repo/dist/apps/demo" },
    getPublicEnv: publicEnv,
  }) as unknown as App;

describe("BuildTarget", () => {
  test("a build writes a minified production tree under the app's dist", () => {
    const target = BuildTarget.production(appWith(() => ({})));
    expect(target).toMatchObject({
      production: true,
      minify: true,
      outDir: "/repo/dist/apps/demo",
      artifactDir: path.join("/repo/dist/apps/demo", ARTIFACT_DIRNAME),
      conditions: ["production"],
    });
    expect(target.define("csr")).toMatchObject({
      "process.env.NODE_ENV": '"production"',
      "process.env.AKAN_BUNDLE_COMMAND": '"build"',
      "process.env.AKAN_PUBLIC_RENDER_ENV": '"csr"',
    });
  });

  test("a dev run writes an unminified tree beside the sources, with no export condition", () => {
    const target = BuildTarget.dev(appWith(() => ({})));
    expect(target).toMatchObject({
      production: false,
      minify: false,
      outDir: "/repo/apps/demo",
      artifactDir: path.join("/repo/apps/demo", ARTIFACT_DIRNAME),
      conditions: [],
    });
    expect(target.define("ssr")["process.env.AKAN_BUNDLE_COMMAND"]).toBe('"start"');
  });

  test("reads the public env once per render env, however many builders ask", () => {
    let reads = 0;
    const target = BuildTarget.dev(
      appWith(() => {
        reads += 1;
        return { AKAN_PUBLIC_A: "1" };
      }),
    );
    expect(target.define("ssr")).toBe(target.define("ssr"));
    expect(target.define("ssr")["process.env.AKAN_PUBLIC_A"]).toBe('"1"');
    expect(target.define("csr")["process.env.AKAN_PUBLIC_RENDER_ENV"]).toBe('"csr"');
    expect(reads).toBe(2);
  });
});
