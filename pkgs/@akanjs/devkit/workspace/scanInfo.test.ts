import { describe, expect, spyOn, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";
import { LibExecutor } from "../executors/libExecutor";
import { makeCliTempWorkspace, tempRoots, writeJson, writeText } from "../test/testHelpers";
import { LibInfo } from "./scanInfo";

const deps: Record<string, string[]> = {
  zeta: [],
  alpha: ["zeta", "mid"],
  mid: ["zeta"],
  beta: [],
  omega: ["alpha", "mid", "zeta"],
};
const insertionOrders = [
  ["zeta", "alpha", "mid", "beta", "omega"],
  ["omega", "beta", "mid", "alpha", "zeta"],
  ["alpha", "omega", "zeta", "mid", "beta"],
  ["beta", "mid", "omega", "zeta", "alpha"],
];

describe("LibInfo.orderOf", () => {
  test("puts a lib after every lib it depends on, whatever order the libs were scanned in", () => {
    for (const names of insertionOrders) {
      const ordered = LibInfo.orderOf(new Map(names.map((name) => [name, deps[name] ?? []])));
      expect(ordered).toEqual(["zeta", "mid", "alpha", "beta", "omega"]);
    }
  });

  test("gives the same order whatever order a lib names its dependencies in", () => {
    const reversed = new Map(Object.entries(deps).map(([name, libDeps]) => [name, libDeps.toReversed()]));
    expect(LibInfo.orderOf(reversed)).toEqual(LibInfo.orderOf(new Map(Object.entries(deps))));
  });

  test("leaves out a dependency that was not scanned, and ends on libs that depend on each other", () => {
    expect(LibInfo.orderOf(new Map([["solo", ["missing"]]]))).toEqual(["solo"]);
    const cycle = new Map([
      ["b", ["a"]],
      ["a", ["b"]],
    ]);
    expect(LibInfo.orderOf(cycle)).toEqual(["b", "a"]);
  });
});

const trackRoot = tempRoots();

const createLibWorkspace = async (libs: Record<string, Record<string, string>>) => {
  const { root, workspace } = trackRoot(await makeCliTempWorkspace());
  await writeJson(path.join(root, "package.json"), { name: "repo", version: "1.0.0", description: "repo" });
  await writeJson(path.join(root, "tsconfig.json"), { compilerOptions: { target: "ESNext", paths: {} } });
  for (const [libName, files] of Object.entries(libs)) {
    const libDir = path.join(root, "libs", libName);
    await writeJson(path.join(libDir, "package.json"), { type: "module", name: `@${libName}`, version: "0.0.1" });
    await writeJson(path.join(libDir, "tsconfig.json"), { compilerOptions: { target: "ESNext", paths: {} } });
    await writeText(path.join(libDir, "akan.config.ts"), "export default {};\n");
    await mkdir(path.join(libDir, "lib", "__scalar"), { recursive: true });
    for (const [file, content] of Object.entries(files)) await writeText(path.join(libDir, file), content);
  }
  const libOf = (libName: string) => LibExecutor.from(workspace, libName);
  return { root, workspace, libOf };
};

const constantsOf = (libInfo: LibInfo | undefined) => [...(libInfo?.file.constant.databases ?? [])];

describe("a scan that writes", () => {
  test("names the line for an ignored record once, with the records of the libs it uses", async () => {
    const { root, libOf } = await createLibWorkspace({
      shared: { "common/uses.ts": 'export { a } from "@libs/util/common/a";\n', "akan.baseline.json": "{}\n" },
      util: { "common/a.ts": "export const a = 1;\n", "akan.baseline.json": "{}\n" },
    });
    await writeText(path.join(root, ".gitignore"), "**/akan.*.json\n");
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode).toBe(0);
    const warned = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const hints = () =>
      warned.mock.calls.map(([message]) => String(message)).filter((said) => said.includes("ignored"));

    await libOf("shared").scan({ write: false });
    expect(hints()).toEqual([]);
    await libOf("shared").scan({ refresh: true });
    expect(hints()).toEqual([
      expect.stringMatching(
        /^libs\/shared\/akan\.baseline\.json and libs\/util\/akan\.baseline\.json are ignored .* add !akan\.baseline\.json as a line/,
      ),
    ]);
    await libOf("util").scan({ refresh: true });
    expect(hints()).toHaveLength(1);
    warned.mockRestore();
  }, 240_000);
});

describe("scan caches", () => {
  test("keep a lib of one workspace apart from the lib of the same name in another", async () => {
    const first = await createLibWorkspace({ shared: { "lib/user/user.constant.ts": "export const user = 1;\n" } });
    const second = await createLibWorkspace({ shared: { "lib/post/post.constant.ts": "export const post = 1;\n" } });

    const firstInfo = await LibInfo.fromExecutor(first.libOf("shared"));
    const secondInfo = await LibInfo.fromExecutor(second.libOf("shared"));

    expect(constantsOf(firstInfo)).toEqual(["user"]);
    expect(constantsOf(secondInfo)).toEqual(["post"]);
    expect(LibInfo.infosOf(first.root).get("shared")).toBe(firstInfo);
    expect(LibInfo.infosOf(second.root).get("shared")).toBe(secondInfo);
    expect(await LibInfo.fromExecutor(first.libOf("shared"))).toBe(firstInfo);
  });

  test("order the libs of one workspace without the libs of another", async () => {
    const first = await createLibWorkspace({ lone: {} });
    const second = await createLibWorkspace({ other: {} });
    await LibInfo.fromExecutor(first.libOf("lone"));
    await LibInfo.fromExecutor(second.libOf("other"));

    expect([...LibInfo.getSortedLibIndices(first.root).keys()]).toEqual(["lone"]);
    expect([...LibInfo.getSortedLibIndices(second.root).keys()]).toEqual(["other"]);
  });

  test("rescan the libs a lib depends on when it is refreshed, each once", async () => {
    const usesLower = 'import { lower } from "@libs/lower";\nexport const uses = lower;\n';
    const { root, libOf } = await createLibWorkspace({
      lower: { "common/lower.ts": "export const lower = 1;\n" },
      middle: { "common/middle.ts": usesLower },
      upper: { "common/upper.ts": `${usesLower}import { middle } from "@libs/middle";\nexport const all = middle;\n` },
    });
    const upper = await LibInfo.fromExecutor(libOf("upper"));
    const lower = LibInfo.infosOf(root).get("lower");
    expect(upper.getScanResult().libDeps.toSorted()).toEqual(["lower", "middle"]);
    expect(constantsOf(lower)).toEqual([]);

    await writeText(path.join(root, "libs/lower/lib/tag/tag.constant.ts"), "export const tag = 1;\n");
    expect(await LibInfo.fromExecutor(libOf("upper"))).toBe(upper);
    expect(LibInfo.infosOf(root).get("lower")).toBe(lower);

    const refreshed = await LibInfo.fromExecutor(libOf("upper"), { refresh: true });
    expect(refreshed).not.toBe(upper);
    expect(constantsOf(LibInfo.infosOf(root).get("lower"))).toEqual(["tag"]);
    expect(refreshed.getLibInfo("lower")).toBe(LibInfo.infosOf(root).get("lower"));
  });

  test("scan a lib that two scopes share once when every scope is scanned at the same time, with the same result", async () => {
    const importOf = (libName: string) =>
      `import { ${libName} } from "@libs/${libName}";\nexport const uses = ${libName};\n`;
    const diamond = {
      base: { "common/base.ts": "export const base = 1;\n", "lib/tag/tag.constant.ts": "export const tag = 1;\n" },
      left: { "common/left.ts": importOf("base") },
      right: { "common/right.ts": importOf("base") },
      top: { "common/top.ts": `${importOf("left")}${importOf("right").replace("uses", "usesRight")}` },
    };
    const describeLibs = (root: string) =>
      Object.fromEntries(
        [...LibInfo.infosOf(root)].map(([libName, info]) => [
          libName,
          { libDeps: info.getScanResult().libDeps.toSorted(), constants: constantsOf(info) },
        ]),
      );

    const sequential = await createLibWorkspace(diamond);
    await LibInfo.fromExecutor(sequential.libOf("top"));

    const concurrent = await createLibWorkspace(diamond);
    const configLoads = spyOn(LibExecutor.prototype, "getConfig");
    try {
      await Promise.all(
        ["top", "left", "right", "base"].map((libName) => LibInfo.fromExecutor(concurrent.libOf(libName))),
      );
      const loadsOf = (libName: string) =>
        configLoads.mock.contexts.filter((exec) => (exec as LibExecutor).name === libName).length;
      expect(loadsOf("base")).toBe(1);
      expect(loadsOf("top")).toBe(1);
    } finally {
      configLoads.mockRestore();
    }
    expect(describeLibs(concurrent.root)).toEqual(describeLibs(sequential.root));
    expect(describeLibs(concurrent.root).top?.libDeps).toEqual(["base", "left", "right"]);
  });
});
