import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import {
  createCallRecorder,
  createFakeExecutor,
  createTempPackage,
  tempRoots,
  writeJson,
  writeText,
} from "@akanjs/devkit/test/testHelpers";
import { PackageRunner } from "./package.runner";
import { PackageScript } from "./package.script";

afterEach(() => CommandContainer.clear());
const track = tempRoots();

describe("PackageScript", () => {
  test("creates a package named name or @scope/name, and refuses any other name before writing", async () => {
    const script = CommandContainer.get(PackageScript);
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace", { getExecs: async () => [["shop"], ["util"], []] }, recorder);
    script.packageRunner.createPackage = async (_workspace, pkgName) => recorder.record("createPackage", pkgName);

    for (const name of ["..", "../x", "@scope/../x", "@scope/x/y", "a/b", "@/x", "/tmp/x", "./x", ".x", "_x", "X", ""])
      await expect(script.createPackage(workspace as never, name)).rejects.toThrow(
        `${JSON.stringify(name)} is no package name; use name or @scope/name, each of lowercase letters, digits, -, . and _, starting with a letter or digit`,
      );
    for (const [name, holder] of [
      ["shop", "apps/shop"],
      ["util", "libs/util"],
    ] as const)
      await expect(script.createPackage(workspace as never, name)).rejects.toThrow(
        `"${name}" is no package name: "${name}" is the name of ${holder}`,
      );
    expect(recorder.names()).toEqual([]);

    for (const name of ["tool", "my-tool.js", "@akanjs/cli", "@my_org/tool_2"])
      await script.createPackage(workspace as never, name);
    expect(recorder.calls.filter((call) => call.name === "createPackage").map((call) => call.args[0])).toEqual([
      "tool",
      "my-tool.js",
      "@akanjs/cli",
      "@my_org/tool_2",
    ]);
  });

  test("wraps package runner calls with spinner lifecycle", async () => {
    const script = CommandContainer.get(PackageScript);
    const recorder = createCallRecorder();
    const pkg = createFakeExecutor("tool", {}, recorder);
    script.packageRunner.buildPackage = async (...args) => recorder.record("buildPackage", ...args);
    script.packageRunner.verifyDistPackage = (async (...args: unknown[]) => {
      recorder.record("verifyDistPackage", ...args);
      return { name: "tool", version: "1.0.0", files: 2, size: 100 };
    }) as never;
    script.packageRunner.scanSync = (async (...args: unknown[]) => {
      recorder.record("scanSync", ...args);
      return { name: "tool" };
    }) as never;

    await script.buildPackage(pkg as never);
    await script.verifyDistPackage(pkg as never);
    const scanResult = (await script.syncPackage(pkg as never)) as unknown as { name: string };

    expect(scanResult).toEqual({ name: "tool" });
    expect(recorder.names()).toEqual([
      "tool.spinning",
      "buildPackage",
      "spinner.succeed",
      "tool.spinning",
      "verifyDistPackage",
      "spinner.succeed",
      "tool.spinning",
      "scanSync",
      "spinner.succeed",
    ]);
  });
});

const frameworkFiles = {
  "pkgs/akanjs/base/scalar.ts": "export class Scalar {}\n",
  "pkgs/akanjs/service/ipcTypes.ts": 'export type AkanIpcMessage = { type: "ready" } | { type: "shutdown" };\n',
  "pkgs/akanjs/server/artifact/ipcTypes.ts": 'export type BuilderMessage = { type: "build" } | { type: "built" };\n',
  "pkgs/akanjs/server/worker/rscWorker.tsx": 'export type InMsg = { type: "render" } | { type: "cancel" };\n',
  "pkgs/akanjs/server/web/rscWorkerHost.ts": 'export type RscInMsg = { type: "chunk" } | { type: "end" };\n',
  "pkgs/akanjs/server/hmrProtocol.ts": 'export type HmrMessage = { type: "reload" } | { type: "ok" };\n',
};

const withFramework = async (architecture: string | null) => {
  const { root, workspace } = track(await createTempPackage("@sample/tool"));
  for (const [file, text] of Object.entries(frameworkFiles)) await writeText(`${root}/${file}`, text);
  if (architecture !== null) await writeText(`${root}/pkgs/akanjs/ARCHITECTURE.md`, architecture);
  return { root, workspace };
};

describe("PackageRunner", () => {
  test("regenerates the framework's ARCHITECTURE.md, and says when it was already current", async () => {
    const { root, workspace } = await withFramework("# Akan\n\nStart at `Scalar`.\n");
    const runner = new PackageRunner();

    expect(await runner.syncArchitecture(workspace)).toEqual({ file: "pkgs/akanjs/ARCHITECTURE.md", changed: true });
    const written = await Bun.file(`${root}/pkgs/akanjs/ARCHITECTURE.md`).text();
    expect(written).toStartWith("# Akan\n\nStart at `Scalar`.\n\n<!-- akan:framework-map:start -->");
    expect(written).toContain("| `ready` | — | — |");
    expect(await runner.syncArchitecture(workspace)).toEqual({ file: "pkgs/akanjs/ARCHITECTURE.md", changed: false });
  });

  test("refuses a workspace without the framework's own ARCHITECTURE.md", async () => {
    const { workspace } = await withFramework(null);

    await expect(new PackageRunner().syncArchitecture(workspace)).rejects.toThrow(
      "pkgs/akanjs/ARCHITECTURE.md is only kept in the akanjs repository",
    );
  });

  test("writes the document but fails on a name it cites that the framework does not declare", async () => {
    const { root, workspace } = await withFramework("# Akan\n\nStart at `Ghost`.\n");

    await expect(new PackageRunner().syncArchitecture(workspace)).rejects.toThrow(
      "`Ghost` is cited outside the generated part but is no framework class",
    );
    expect(await Bun.file(`${root}/pkgs/akanjs/ARCHITECTURE.md`).text()).toContain("<!-- akan:framework-map:end -->");
  });

  test("builds package without build.ts by copying source and generating package metadata", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/package.json`, {
      name: "repo",
      version: "1.0.0",
      description: "repo",
      dependencies: {
        lodash: "4.0.0",
        "react-icons": "5.0.0",
        "tailwind-scrollbar": "4.0.0",
      },
      devDependencies: {
        commander: "14.0.0",
        typescript: "6.0.0",
      },
    });
    await writeText(
      `${root}/pkgs/@sample/tool/index.ts`,
      [
        'import "lodash";',
        'import { AiOutlineApi } from "react-icons/ai";',
        'import type { Config } from "typescript";',
        'import type { DebouncedFunc } from "lodash";',
        'import "node:path";',
        'import "@sample/tool/client";',
        "export const value = AiOutlineApi;",
        "export type ToolConfig = Config & { debounced?: DebouncedFunc<() => void> };",
        "",
      ].join("\n"),
    );
    await writeText(`${root}/pkgs/@sample/tool/styles.css`, '@plugin "tailwind-scrollbar";\n');
    await writeText(`${root}/pkgs/@sample/tool/index.test.ts`, 'import "commander";\n');
    const runner = new PackageRunner();

    await runner.buildPackage(pkg);

    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/package.json`).exists()).toBe(true);
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/index.ts`).exists()).toBe(true);
    const distPackageJson = (await Bun.file(`${root}/dist/pkgs/@sample/tool/package.json`).json()) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(Object.keys(distPackageJson.dependencies)).toEqual(["lodash", "react-icons", "tailwind-scrollbar"]);
    expect(distPackageJson.dependencies).toEqual({
      lodash: "4.0.0",
      "react-icons": "5.0.0",
      "tailwind-scrollbar": "4.0.0",
    });
    expect(distPackageJson.devDependencies).toEqual({ typescript: "6.0.0" });
  });

  test("writes the scanned dependencies into the manifest a custom build.ts made, leaving the source alone", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/package.json`, {
      name: "repo",
      version: "1.0.0",
      description: "repo",
      dependencies: { lodash: "4.0.0" },
      devDependencies: { commander: "14.0.0" },
    });
    const sourceManifest = `${JSON.stringify(
      { name: "@sample/tool", version: "0.1.0", dependencies: {}, devDependencies: {} },
      null,
      2,
    )}\n`;
    await writeText(`${root}/pkgs/@sample/tool/package.json`, sourceManifest);
    await writeText(
      `${root}/pkgs/@sample/tool/build.ts`,
      [
        'import type { Command } from "commander";',
        'const pkgJson = await Bun.file(import.meta.dir + "/package.json").json();',
        'const commandName: keyof Command = "name";',
        'if (commandName !== "name") throw new Error("unexpected command type");',
        'const out = process.cwd() + "/dist/pkgs/@sample/tool";',
        'await Bun.write(out + "/package.json", JSON.stringify({ ...pkgJson, main: "./index.js" }));',
        'await Bun.write(out + "/custom-build.txt", "ok");',
        "",
      ].join("\n"),
    );
    await writeText(`${root}/pkgs/@sample/tool/index.ts`, 'import "lodash";\nexport const value = 1;\n');
    await writeText(`${root}/pkgs/@sample/tool/README.md`, "# Tool\n");
    await writeText(`${root}/pkgs/@sample/tool/README.ko.md`, "# Tool KO\n");
    await writeText(`${root}/LICENSE`, "MIT License\n");
    const runner = new PackageRunner();

    await runner.buildPackage(pkg);

    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/LICENSE`).text()).toBe("MIT License\n");
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/custom-build.txt`).text()).toBe("ok");
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/README.md`).text()).toBe("# Tool\n");
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/README.ko.md`).text()).toBe("# Tool KO\n");
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/package.json`).json()).toEqual({
      name: "@sample/tool",
      version: "0.1.0",
      dependencies: { lodash: "4.0.0" },
      devDependencies: { commander: "14.0.0" },
      main: "./index.js",
    });
    expect(await Bun.file(`${root}/pkgs/@sample/tool/package.json`).text()).toBe(sourceManifest);
  });

  test("keeps the dependencies a custom build.ts dropped from its manifest out of the dist", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/package.json`, {
      name: "repo",
      version: "1.0.0",
      description: "repo",
      dependencies: { lodash: "4.0.0" },
    });
    await writeJson(`${root}/pkgs/@sample/tool/package.json`, {
      name: "@sample/tool",
      version: "0.1.0",
      dependencies: { lodash: "4.0.0" },
      devDependencies: {},
    });
    await writeText(
      `${root}/pkgs/@sample/tool/build.ts`,
      [
        'const { dependencies, devDependencies, ...pkgJson } = await Bun.file(import.meta.dir + "/package.json").json();',
        'await Bun.write(process.cwd() + "/dist/pkgs/@sample/tool/package.json", JSON.stringify(pkgJson));',
        "",
      ].join("\n"),
    );
    await writeText(`${root}/pkgs/@sample/tool/index.ts`, 'import "lodash";\nexport const value = 1;\n');

    await new PackageRunner().buildPackage(pkg);

    const distPackageJson = (await Bun.file(`${root}/dist/pkgs/@sample/tool/package.json`).json()) as object;
    expect(distPackageJson).not.toHaveProperty("dependencies");
    expect(distPackageJson).not.toHaveProperty("devDependencies");
  });

  test("keeps framework optional peers out of generated runtime dependencies", async () => {
    const { root, pkg } = track(await createTempPackage("akanjs"));
    await writeJson(`${root}/package.json`, {
      name: "repo",
      version: "1.0.0",
      description: "repo",
      dependencies: { lodash: "4.0.0" },
      devDependencies: { "@types/bun": "1.4.0", typescript: "6.0.0" },
    });
    await writeJson(`${root}/pkgs/akanjs/package.json`, {
      name: "akanjs",
      version: "0.1.0",
      description: "tool",
      exports: {},
      peerDependencies: {
        "react-icons": "5.0.0",
        "tailwind-scrollbar": "4.0.0",
      },
      peerDependenciesMeta: {
        "react-icons": { optional: true },
        "tailwind-scrollbar": { optional: true },
      },
    });
    await writeText(
      `${root}/pkgs/akanjs/index.ts`,
      [
        'import "lodash";',
        'import { AiOutlineApi } from "react-icons/ai";',
        "export const value = AiOutlineApi;",
        "",
      ].join("\n"),
    );
    await writeText(`${root}/pkgs/akanjs/styles.css`, '@plugin "tailwind-scrollbar";\n');
    const runner = new PackageRunner();

    await runner.buildPackage(pkg);

    const distPackageJson = (await Bun.file(`${root}/dist/pkgs/akanjs/package.json`).json()) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      peerDependencies: Record<string, string>;
      peerDependenciesMeta: Record<string, { optional: boolean }>;
    };
    expect(distPackageJson.dependencies).toEqual({ lodash: "4.0.0" });
    expect(distPackageJson.devDependencies).toEqual({ "@types/bun": "1.4.0" });
    expect(distPackageJson.peerDependencies).toEqual({
      "react-icons": "5.0.0",
      "tailwind-scrollbar": "4.0.0",
    });
    expect(distPackageJson.peerDependenciesMeta).toEqual({
      "react-icons": { optional: true },
      "tailwind-scrollbar": { optional: true },
    });
  });

  test("keeps an embedded workspace package out of generated dependencies", async () => {
    const { root, pkg } = track(await createTempPackage("akanjs"));
    await writeJson(`${root}/package.json`, {
      name: "repo",
      version: "1.0.0",
      description: "repo",
      dependencies: { lodash: "4.0.0" },
      devDependencies: { "@types/bun": "1.4.0" },
    });
    await writeJson(`${root}/pkgs/use-agentic/package.json`, {
      name: "use-agentic",
      version: "0.1.0",
      description: "core",
      exports: {},
    });
    await writeText(
      `${root}/pkgs/akanjs/index.ts`,
      [
        'import "lodash";',
        'import { useAgent } from "use-agentic";',
        'import type { ChatMessage } from "use-agentic";',
        "export const value = useAgent;",
        "export type Message = ChatMessage;",
        "",
      ].join("\n"),
    );
    const runner = new PackageRunner();

    await runner.buildPackage(pkg);

    const distPackageJson = (await Bun.file(`${root}/dist/pkgs/akanjs/package.json`).json()) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(distPackageJson.dependencies).toEqual({ lodash: "4.0.0" });
    expect(distPackageJson.devDependencies).toEqual({ "@types/bun": "1.4.0" });
  });

  test("fails when a scanned dependency is missing from the root package.json", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeText(`${root}/pkgs/@sample/tool/index.ts`, 'import "missing-package";\nexport const value = 1;\n');
    const runner = new PackageRunner();

    await expect(runner.buildPackage(pkg)).rejects.toThrow(
      "Missing dependency versions in root package.json: missing-package",
    );
  });

  test("leaves a package's local/ run artifacts, its lint baseline and its changelog out of the dist it builds", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/package.json`, { name: "repo", version: "1.0.0", description: "repo" });
    await writeText(`${root}/pkgs/@sample/tool/index.ts`, "export const value = 1;\n");
    await writeText(`${root}/pkgs/@sample/tool/local/testing.sqlite`, "db\n");
    await writeText(
      `${root}/pkgs/@sample/tool/akan.baseline.json`,
      '{\n  "akan.size.file": {\n    "index.ts": 900\n  }\n}\n',
    );
    await writeText(`${root}/pkgs/@sample/tool/CHANGELOG.md`, "# @sample/tool\n");

    await new PackageRunner().buildPackage(pkg);

    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/index.ts`).exists()).toBe(true);
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/local/testing.sqlite`).exists()).toBe(false);
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/akan.baseline.json`).exists()).toBe(false);
    expect(await Bun.file(`${root}/dist/pkgs/@sample/tool/CHANGELOG.md`).exists()).toBe(false);
  });

  test("leaves tests, fixtures and test helpers out of the dist of a package that ships its source", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/package.json`, { name: "repo", version: "1.0.0", description: "repo" });
    const source = `${root}/pkgs/@sample/tool`;
    await writeText(`${source}/index.ts`, "export const value = 1;\n");
    await writeText(`${source}/bunfig.toml`, '[test]\npreload = ["./test/preload.ts"]\n');
    const left = [
      "index.test.ts",
      "tui/app.test.tsx",
      "csrE2e/stack.e2e.test.ts",
      "agent/group.spec.ts",
      "agent/group.fixture.ts",
      "executors/keys.fixture.json",
      "lint/__fixtures__/no-web-storage/fixture.json",
      "lint/__fixtures__/no-web-storage/invalid.tsx",
      "test/preload.ts",
      "test/testHelpers.ts",
    ];
    const kept = [
      "app/applicationTestPreload.ts",
      "platformTest/PlatformTestRun.ts",
      "workflow/testSource.ts",
      "workflow/test/nested.ts",
      "templates/appSample/lib/task/task.signal.test.ts",
      "templates/appSample/test/helper.ts",
    ];
    for (const file of [...left, ...kept]) await writeText(`${source}/${file}`, "export {};\n");

    await new PackageRunner().buildPackage(pkg);

    const dist = `${root}/dist/pkgs/@sample/tool`;
    const shipped = async (files: string[]) =>
      (
        await Promise.all(files.map(async (file) => ((await Bun.file(`${dist}/${file}`).exists()) ? [file] : [])))
      ).flat();
    expect(await shipped(left)).toEqual([]);
    expect(await shipped(kept)).toEqual(kept);
    expect(await shipped(["index.ts", "bunfig.toml"])).toEqual(["index.ts"]);
    const folders = await Array.fromAsync(new Bun.Glob("*/").scan({ cwd: dist, onlyFiles: false }));
    expect(folders.sort()).toEqual(["app", "platformTest", "templates", "workflow"]);
  });

  test("keeps a test/ folder in the dist when the package's exports name a file in it", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/package.json`, { name: "repo", version: "1.0.0", description: "repo" });
    const source = `${root}/pkgs/@sample/tool`;
    await writeJson(`${source}/package.json`, {
      name: "@sample/tool",
      version: "0.1.0",
      description: "tool",
      exports: { ".": "./index.ts", "./test": { types: "./test/index.ts", default: "./test/index.ts" } },
    });
    await writeText(`${source}/index.ts`, "export const value = 1;\n");
    await writeText(`${source}/test/index.ts`, 'export * from "./sampleOf";\n');
    await writeText(`${source}/test/sampleOf.ts`, "export const sampleOf = () => 1;\n");
    await writeText(`${source}/test/sampleOf.test.ts`, "export {};\n");

    await new PackageRunner().buildPackage(pkg);

    const dist = `${root}/dist/pkgs/@sample/tool`;
    expect(await Bun.file(`${dist}/test/index.ts`).exists()).toBe(true);
    expect(await Bun.file(`${dist}/test/sampleOf.ts`).exists()).toBe(true);
    expect(await Bun.file(`${dist}/test/sampleOf.test.ts`).exists()).toBe(false);
  });

  test("rejects a dist package that would publish local/ run artifacts", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/dist/pkgs/@sample/tool/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
    });
    await writeText(`${root}/dist/pkgs/@sample/tool/README.md`, "# Tool\n");
    await writeText(`${root}/dist/pkgs/@sample/tool/README.ko.md`, "# Tool KO\n");
    pkg.workspace.spawn = (async () =>
      JSON.stringify([
        { files: [{ path: "package.json" }, { path: "local/testing.sqlite" }, { path: "local/run.log" }], size: 9 },
      ])) as never;

    await expect(new PackageRunner().verifyDistPackage(pkg)).rejects.toThrow("local/");
  });

  test("rejects a dist package that would publish a lint baseline, an embedded package's included", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/dist/pkgs/@sample/tool/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
    });
    await writeText(`${root}/dist/pkgs/@sample/tool/README.md`, "# Tool\n");
    await writeText(`${root}/dist/pkgs/@sample/tool/README.ko.md`, "# Tool KO\n");
    pkg.workspace.spawn = (async () =>
      JSON.stringify([
        { files: [{ path: "package.json" }, { path: "vendor/use-agentic/akan.baseline.json" }], size: 9 },
      ])) as never;

    await expect(new PackageRunner().verifyDistPackage(pkg)).rejects.toThrow(
      "@sample/tool would publish its workspace's lint baseline: vendor/use-agentic/akan.baseline.json",
    );
  });

  test("rejects a dist package that would publish a changelog, an embedded package's included", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/dist/pkgs/@sample/tool/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
    });
    await writeText(`${root}/dist/pkgs/@sample/tool/README.md`, "# Tool\n");
    await writeText(`${root}/dist/pkgs/@sample/tool/README.ko.md`, "# Tool KO\n");
    pkg.workspace.spawn = (async () =>
      JSON.stringify([
        {
          files: [{ path: "package.json" }, { path: "CHANGELOG.md" }, { path: "vendor/use-agentic/CHANGELOG.md" }],
          size: 9,
        },
      ])) as never;

    await expect(new PackageRunner().verifyDistPackage(pkg)).rejects.toThrow(
      "@sample/tool would publish a changelog, which is kept in the repository: CHANGELOG.md, vendor/use-agentic/CHANGELOG.md",
    );
  });

  test("rejects an akanjs dist that would publish the framework's ARCHITECTURE.md", async () => {
    const { root, pkg } = track(await createTempPackage("akanjs"));
    await writeJson(`${root}/dist/pkgs/akanjs/package.json`, {
      name: "akanjs",
      version: "1.2.3",
      publishConfig: { access: "public" },
      exports: { ".": { types: "./types/index.d.ts", import: "./index.ts" } },
    });
    await writeText(`${root}/dist/pkgs/akanjs/README.md`, "# Akan\n");
    await writeText(`${root}/dist/pkgs/akanjs/README.ko.md`, "# Akan KO\n");
    const packed = (paths: string[]) =>
      (async () => JSON.stringify([{ files: paths.map((path) => ({ path })), size: 9 }])) as never;

    pkg.workspace.spawn = packed(["package.json", "ARCHITECTURE.md"]);
    await expect(new PackageRunner().verifyDistPackage(pkg)).rejects.toThrow(
      "akanjs would publish ARCHITECTURE.md, a contributor document kept in the repository",
    );
    pkg.workspace.spawn = packed(["package.json", "README.md"]);
    await expect(new PackageRunner().verifyDistPackage(pkg)).resolves.toMatchObject({ name: "akanjs", files: 2 });
  });

  const writeDistWithPackedPaths = async (paths: string[], exports?: Record<string, unknown>) => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    const dist = `${root}/dist/pkgs/@sample/tool`;
    await writeJson(`${dist}/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
      ...(exports ? { exports } : {}),
    });
    await writeText(`${dist}/README.md`, "# Tool\n");
    await writeText(`${dist}/README.ko.md`, "# Tool KO\n");
    pkg.workspace.spawn = (async () =>
      JSON.stringify([{ files: paths.map((filePath) => ({ path: filePath })), size: 9 }])) as never;
    return { dist, pkg };
  };

  test("rejects a dist package that would publish a test, a fixture or a test helper", async () => {
    const { pkg } = await writeDistWithPackedPaths([
      "package.json",
      "index.ts",
      "index.test.ts",
      "tui/app.test.tsx",
      "agent/group.fixture.ts",
      "executors/keys.fixture.json",
      "lint/__fixtures__/no-web-storage/invalid.tsx",
      "test/testHelpers.ts",
      "vendor/tool/src/lib.spec.ts",
      "types/test.d.ts",
      "vendor/tool/src/commands/test.ts",
      "templates/appSample/lib/task/task.signal.test.ts",
    ]);

    const verify = new PackageRunner().verifyDistPackage(pkg);

    await expect(verify).rejects.toThrow(
      "@sample/tool would publish 7 test or fixture file(s), which only its own suite reads: index.test.ts, " +
        "tui/app.test.tsx, agent/group.fixture.ts, executors/keys.fixture.json, " +
        "lint/__fixtures__/no-web-storage/invalid.tsx (+2 more)",
    );
  });

  test("accepts a packed test/ folder that the exports map names, and a scaffold's sample tests", async () => {
    const { pkg } = await writeDistWithPackedPaths(
      [
        "package.json",
        "test/index.ts",
        "test/sampleOf.ts",
        "types/test/index.d.ts",
        "templates/appSample/lib/task/task.signal.test.ts",
        "templates/appSample/lib/task/task.signal.spec.ts",
      ],
      { ".": "./index.ts", "./test": { types: "./types/test/index.d.ts", import: "./test/index.ts" } },
    );

    await expect(new PackageRunner().verifyDistPackage(pkg)).resolves.toMatchObject({ files: 6 });
  });

  test("rejects a dist package whose shipped file imports a test file the build leaves out", async () => {
    const { dist, pkg } = await writeDistWithPackedPaths(["package.json", "index.ts"]);
    await writeText(
      `${dist}/workflow/source.ts`,
      [
        'import { tempRoots } from "../test/testHelpers";',
        'import type { Table } from "./runtimeTable.fixture";',
        'import { testSource } from "./testSource";',
        '// import { sample } from "./generated.test";',
        "export const source = (table: Table) => [tempRoots, testSource, table];",
        "",
      ].join("\n"),
    );
    await writeText(`${dist}/templates/app/lib/sample.ts`, 'import { helper } from "./sample.fixture";\n');

    const verify = new PackageRunner().verifyDistPackage(pkg);

    await expect(verify).rejects.toThrow(
      "@sample/tool dist imports 2 test file(s), which are left out of the package:\n" +
        "  workflow/source.ts imports test/testHelpers\n" +
        "  workflow/source.ts imports workflow/runtimeTable.fixture\n",
    );
  });

  test("verifies dist package metadata with npm pack dry-run", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/dist/pkgs/@sample/tool/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
      bin: { tool: "./index.js" },
    });
    await writeText(`${root}/dist/pkgs/@sample/tool/README.md`, "# Tool\n");
    await writeText(`${root}/dist/pkgs/@sample/tool/README.ko.md`, "# Tool KO\n");
    pkg.workspace.spawn = (async (...args: unknown[]) => {
      expect(args).toEqual(["npm", ["pack", "--dry-run", "--json", `${root}/dist/pkgs/@sample/tool`], { cwd: root }]);
      return JSON.stringify([{ files: [{ path: "package.json" }, { path: "index.js" }], size: 1234 }]);
    }) as never;

    const result = await new PackageRunner().verifyDistPackage(pkg);

    expect(result).toEqual({ name: "@sample/tool", version: "1.2.3", files: 2, size: 1234 });
  });

  test("rejects a dist package that names a licence and carries no licence text", async () => {
    const { dist, pkg } = await writeDistWithPackedPaths(["package.json"]);
    const manifest = { name: "@sample/tool", version: "1.2.3", publishConfig: { access: "public" } };
    const verify = async (license?: string) => {
      await writeJson(`${dist}/package.json`, { ...manifest, license });
      return await new PackageRunner().verifyDistPackage(pkg);
    };

    await expect(verify("MIT")).rejects.toThrow(
      "@sample/tool is MIT and its dist carries no LICENSE; the build copies the one at the workspace root",
    );
    await expect(verify("UNLICENSED")).resolves.toMatchObject({ name: "@sample/tool" });
    await expect(verify()).resolves.toMatchObject({ name: "@sample/tool" });
    await writeText(`${dist}/LICENSE`, "MIT License\n");
    await expect(verify("MIT")).resolves.toMatchObject({ name: "@sample/tool" });
  });

  test("rejects dist package bins that still point at TypeScript sources", async () => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    await writeJson(`${root}/dist/pkgs/@sample/tool/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
      bin: { tool: "./index.ts" },
    });
    await writeText(`${root}/dist/pkgs/@sample/tool/README.md`, "# Tool\n");
    await writeText(`${root}/dist/pkgs/@sample/tool/README.ko.md`, "# Tool KO\n");

    await expect(new PackageRunner().verifyDistPackage(pkg)).rejects.toThrow(
      "dist bin entries must not point at TypeScript sources",
    );
  });

  // Imports its own subpaths like `@akanjs/devkit`; Bun matches `exports` exactly, so `"./*": "./*"` reaches neither.
  const writeSelfImportingDist = async (exports: Record<string, unknown>) => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    const dist = `${root}/dist/pkgs/@sample/tool`;
    await writeJson(`${dist}/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
      exports,
    });
    await writeText(`${dist}/README.md`, "# Tool\n");
    await writeText(`${dist}/README.ko.md`, "# Tool KO\n");
    await writeText(`${dist}/executors.ts`, "export const run = () => 1;\n");
    await writeText(`${dist}/frontendBuild/index.ts`, "export const build = () => 1;\n");
    await writeText(
      `${dist}/proc.ts`,
      [
        '// Import values from the owning facet: import { Gone } from "@sample/tool/goneFacet";',
        'import { run } from "@sample/tool/executors";',
        'import { build } from "@sample/tool/frontendBuild";',
        "export const proc = () => run() + build();",
        "",
      ].join("\n"),
    );
    await writeText(`${dist}/proc.test.ts`, 'export const fixture = "@sample/tool/neverResolves";\n');
    await writeText(`${dist}/lint/__fixtures__/rule/bad.tsx`, 'import { Gone } from "@sample/tool/neverResolves";\n');
    pkg.workspace.spawn = (async () => JSON.stringify([{ files: [{ path: "package.json" }], size: 1 }])) as never;
    return pkg;
  };

  test("rejects a dist package whose exports map cannot reach an imported subpath", async () => {
    const pkg = await writeSelfImportingDist({ ".": "./index.ts", "./*": "./*" });

    const verify = new PackageRunner().verifyDistPackage(pkg);

    await expect(verify).rejects.toThrow("@sample/tool dist imports 2 subpath(s) no consumer can resolve");
    await expect(verify).rejects.toThrow("@sample/tool/executors — its exports map yields ./executors");
    // The directory facet is the trap `existsSync` misses: `./frontendBuild` is a real directory.
    await expect(verify).rejects.toThrow("@sample/tool/frontendBuild — its exports map yields ./frontendBuild");
  });

  test("accepts an exports map covering file facets, directory facets, and explicit extensions", async () => {
    const pkg = await writeSelfImportingDist({
      ".": "./index.ts",
      "./frontendBuild": "./frontendBuild/index.ts",
      "./*.ts": "./*.ts",
      "./*": "./*.ts",
    });

    // Passing means the comment, `.test.ts` and lint fixture above, each naming an unresolvable subpath, were ignored.
    await expect(new PackageRunner().verifyDistPackage(pkg)).resolves.toMatchObject({ name: "@sample/tool" });
  });

  // @akanjs/devkit 3.1.0 shipped `import type … from "@akanjs/native/api"`, which no installed workspace can resolve.
  const writeNativeImportingDist = async (source: string) => {
    const { root, pkg } = track(await createTempPackage("@sample/tool"));
    const dist = `${root}/dist/pkgs/@sample/tool`;
    await writeJson(`${dist}/package.json`, {
      name: "@sample/tool",
      version: "1.2.3",
      publishConfig: { access: "public" },
    });
    await writeText(`${dist}/README.md`, "# Tool\n");
    await writeText(`${dist}/README.ko.md`, "# Tool KO\n");
    await writeText(`${dist}/mobile/nativeApi.ts`, source);
    pkg.workspace.spawn = (async () => JSON.stringify([{ files: [{ path: "package.json" }], size: 1 }])) as never;
    return pkg;
  };

  test("rejects a dist package that imports a package no registry carries, type-only imports included", async () => {
    const pkg = await writeNativeImportingDist(
      [
        'import type { ServerPolicy } from "@akanjs/native/api";',
        'import { useAgent } from "use-agentic";',
        "export type Policy = ServerPolicy;",
        "export const agent = useAgent;",
        "",
      ].join("\n"),
    );

    const verify = new PackageRunner().verifyDistPackage(pkg);

    await expect(verify).rejects.toThrow(
      "@sample/tool dist imports 2 specifier(s) of a package that is never published",
    );
    await expect(verify).rejects.toThrow("@akanjs/native/api — imported by mobile/nativeApi.ts");
    await expect(verify).rejects.toThrow("use-agentic — imported by mobile/nativeApi.ts");
  });

  test("accepts native types reached through akanjs and a native specifier resolved only at runtime", async () => {
    const pkg = await writeNativeImportingDist(
      [
        'import type { ServerPolicy } from "akanjs/native/api";',
        'export const entryOf = (dir: string) => Bun.resolveSync("@akanjs/native/api", dir);',
        "export type Policy = ServerPolicy;",
        "",
      ].join("\n"),
    );

    await expect(new PackageRunner().verifyDistPackage(pkg)).resolves.toMatchObject({ name: "@sample/tool" });
  });
});

describe("release versioning", () => {
  //? Changesets raises a package a major when a peer of it moves a minor, and the fixed group then takes every package
  //? there. With this option it does so only once the peer leaves the range, which an exact pin does at every minor.
  test("a minor release stays a minor, though a published package names a sibling as a peer", async () => {
    const repoRoot = path.resolve(import.meta.dir, "../../../..");
    const config = (await Bun.file(path.join(repoRoot, ".changeset/config.json")).json()) as {
      ___experimentalUnsafeOptions_WILL_CHANGE_IN_PATCH?: { onlyUpdatePeerDependentsWhenOutOfRange?: boolean };
    };
    expect(config.___experimentalUnsafeOptions_WILL_CHANGE_IN_PATCH?.onlyUpdatePeerDependentsWhenOutOfRange).toBe(true);

    const published = PackageRunner.publishableAkanPackages as readonly string[];
    const siblingPeers = (
      await Promise.all(
        published.map(async (name) => {
          const manifest = (await Bun.file(path.join(repoRoot, "pkgs", name, "package.json")).json()) as {
            peerDependencies?: Record<string, string>;
          };
          return Object.entries(manifest.peerDependencies ?? {})
            .filter(([peer]) => published.includes(peer))
            .map(([peer, range]) => ({ name, peer, range }));
        }),
      )
    ).flat();
    expect(siblingPeers).toContainEqual({
      name: "@akanjs/cli",
      peer: "@akanjs/code",
      range: expect.stringMatching(/^\^/),
    });
    expect(siblingPeers.filter(({ range }) => !range.startsWith("^"))).toEqual([]);
  });
});
