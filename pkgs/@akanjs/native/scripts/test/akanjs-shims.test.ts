import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pagePluginIds, planShims, shimDrift, withPluginExports, writeShims } from "../akanjs-shims.ts";

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "akanjs-shims-"));
  const plugins = join(root, "plugins");
  for (const [id, page] of [
    ["camera", true],
    ["app", true],
    ["headless", false],
  ] as const) {
    mkdirSync(join(plugins, id, "src"), { recursive: true });
    writeFileSync(join(plugins, id, "native-plugin.json"), JSON.stringify({ id }));
    if (page) writeFileSync(join(plugins, id, "src", "index.ts"), "");
  }
  const akanjs = join(root, "akanjs");
  mkdirSync(join(akanjs, "client", "native"), { recursive: true });
  writeFileSync(join(akanjs, "client", "native", "gone.ts"), "");
  writeFileSync(
    join(akanjs, "package.json"),
    JSON.stringify({
      name: "akanjs",
      exports: { "./client/native": {}, "./client/native/gone": {}, "./native/api": {} },
    }),
  );
  return { root, plugins, akanjs };
};

test("lists the plugins that carry a page API, sorted", () => {
  const { root, plugins } = fixture();
  expect(pagePluginIds(plugins)).toEqual(["app", "camera"]);
  rmSync(root, { recursive: true });
});

test("refuses a manifest whose id is not its folder", () => {
  const { root, plugins } = fixture();
  writeFileSync(join(plugins, "camera", "native-plugin.json"), JSON.stringify({ id: "cam" }));
  expect(() => pagePluginIds(plugins)).toThrow('plugins/camera/native-plugin.json names the id "cam"');
  rmSync(root, { recursive: true });
});

test("puts the plugin paths right after ./client/native and drops the ones no plugin backs", () => {
  const exports = withPluginExports({ "./a": 1, "./client/native": 2, "./client/native/gone": 3, "./z": 4 }, ["app"]);
  expect(Object.keys(exports)).toEqual(["./a", "./client/native", "./client/native/app", "./z"]);
  expect(exports["./client/native/app"]).toEqual({
    import: "./client/native/app.ts",
    types: "./client/native/app.ts",
    default: "./client/native/app.ts",
  });
});

test("reports drift, then writes it away", () => {
  const { root, plugins, akanjs } = fixture();
  const plan = planShims(akanjs, pagePluginIds(plugins));
  expect(shimDrift(akanjs, plan)).toEqual({
    stale: ["client/native/app.ts", "client/native/camera.ts", "package.json"],
    extra: ["client/native/gone.ts"],
  });
  writeShims(akanjs, plan);
  expect(shimDrift(akanjs, plan)).toEqual({ stale: [], extra: [] });
  expect(readdirSync(join(akanjs, "client", "native")).sort()).toEqual(["app.ts", "camera.ts"]);
  expect(readFileSync(join(akanjs, "client", "native", "camera.ts"), "utf8")).toBe(
    'export * from "@akanjs/native/plugins/camera";\n',
  );
  rmSync(root, { recursive: true });
});
