import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { generatedLibFacetFiles } from "akanjs/common";
import { Prompter } from "../guideline/prompter";
import { tempDirs } from "../test/testHelpers";
import {
  appRootAllowedDirs,
  appRootAllowedFiles,
  facetIndexShadowOf,
  isAllowedLibFacetRootFile,
  libFacetRootAllowedFiles,
  libFacetRootHintOf,
  libRootAllowedDirs,
  libRootAllowedFiles,
  moduleTestTargetOf,
  rootEntryHintOf,
} from "./workspaceLayout";

const devkitRoot = path.resolve(import.meta.dir, "..");
const makeTempRoot = tempDirs("akan-workspace-layout-");

describe("app root layout allowlist", () => {
  test("admits the scoped agent guides sync writes into every app", () => {
    expect(appRootAllowedFiles.has("AGENTS.md")).toBe(true);
    expect(appRootAllowedFiles.has("CLAUDE.md")).toBe(true);
  });

  test("admits what an app does without a window", () => {
    expect(appRootAllowedFiles.has("background.ts")).toBe(true);
    expect(libRootAllowedFiles.has("background.ts")).toBe(false);
  });

  test("admits every documented app root folder", () => {
    for (const dirname of [".akan", "plugin", "script", "secrets", "srvkit", "webkit"]) {
      expect(appRootAllowedDirs.has(dirname)).toBe(true);
    }
  });

  test("admits the native plugins an app owns, and a lib too", () => {
    expect(appRootAllowedDirs.has("native")).toBe(true);
    expect(libRootAllowedDirs.has("native")).toBe(true);
  });

  test("rejects an app root entry no facet owns", () => {
    expect(appRootAllowedFiles.has("helper.ts")).toBe(false);
    expect(appRootAllowedDirs.has("base")).toBe(false);
  });

  test("names what a Capacitor app kept in its root as a leftover, not an unknown entry", () => {
    for (const name of ["android", "ios", "mobile", "capacitor.config.ts", "capacitor.config.json"]) {
      expect(appRootAllowedFiles.has(name) || appRootAllowedDirs.has(name)).toBe(false);
      expect(rootEntryHintOf("app", name)).toContain("dist/native/<app>/<target>");
    }
    expect(rootEntryHintOf("app", "base")).toBeNull();
    expect(rootEntryHintOf("lib", "ios")).toBeNull();
  });
});

describe("lib root layout allowlist", () => {
  test("admits what the libRoot template and scan write", () => {
    for (const filename of ["AGENTS.md", "akan.config.ts", "akan.lib.json", "client.ts", "index.ts", "server.ts"]) {
      expect(libRootAllowedFiles.has(filename)).toBe(true);
    }
    for (const dirname of ["common", "env", "lib", "page", "plugin", "private", "public", "srvkit", "ui", "webkit"]) {
      expect(libRootAllowedDirs.has(dirname)).toBe(true);
    }
  });

  test("the libRoot tsconfig template references no file the templates do not write", async () => {
    const template = path.resolve(import.meta.dir, "../templates/libRoot/tsconfig.json.template");
    expect((Bun.JSONC.parse(await Bun.file(template).text()) as { references?: unknown }).references).toBeUndefined();
  });

  test("admits a lib's own tooling folder, which nothing runs or ships", () => {
    expect(libRootAllowedDirs.has("script")).toBe(true);
  });

  test("rejects a lib root entry no facet owns", () => {
    expect(libRootAllowedFiles.has("helper.ts")).toBe(false);
    expect(libRootAllowedDirs.has("base")).toBe(false);
  });

  test("rejects the app-only run and mobile entries", () => {
    for (const filename of ["main.ts", "akan.app.json"]) {
      expect(libRootAllowedFiles.has(filename)).toBe(false);
    }
    for (const dirname of [".akan", "secrets"]) {
      expect(libRootAllowedDirs.has(dirname)).toBe(false);
    }
  });
});

describe("hand-written facet index", () => {
  test("flags every index Bun resolves ahead of the generated barrel, at the root of each barrel facet", () => {
    for (const facet of ["ui", "webkit", "srvkit", "common", "plugin"])
      for (const filename of ["index.tsx", "index.jsx", "index.mts"])
        expect(facetIndexShadowOf(`${facet}/${filename}`)).toContain(`shadows the generated ${facet}/index.ts`);
    expect(facetIndexShadowOf("ui/index.tsx")).toContain("Delete it");
  });

  test("leaves the generated barrel, a folder namespace, and folders without a barrel alone", () => {
    for (const relativePath of [
      "ui/index.ts",
      "ui/index.js",
      "ui/Chat/index.tsx",
      "ui/Chat/index_.tsx",
      "page/index.tsx",
      "lib/index.tsx",
      "index.tsx",
    ])
      expect(facetIndexShadowOf(relativePath)).toBeNull();
  });
});

describe("lib facet root allowlist", () => {
  test("admits the generated support facets", () => {
    expect(isAllowedLibFacetRootFile("cnst.ts")).toBe(true);
    expect(isAllowedLibFacetRootFile("option.ts")).toBe(true);
  });

  test("the akan-module skill lists the generated lib root files, and option.ts as hand-written", async () => {
    const skill = (await Bun.file(path.join(devkitRoot, "codeAgent/skills/akan-module/SKILL.md")).text()).replace(
      /\s+/g,
      " ",
    );
    const generated = skill.slice(
      skill.indexOf("Never hand-edit a generated registry file"),
      skill.indexOf("scanner output"),
    );
    for (const file of generatedLibFacetFiles) expect(generated).toContain(`\`${file}\``);
    expect(generated).not.toContain("option.ts");
    expect(skill).toContain("`lib/option.ts` beside them is yours");
    expect(await Bun.file(path.join(devkitRoot, "templates/lib/option.ts")).exists()).toBe(false);
    expect(await Bun.file(path.join(devkitRoot, "templates/app/lib/option.ts")).exists()).toBe(true);
  });

  test("rejects a hand-written file beside the barrels", () => {
    expect(isAllowedLibFacetRootFile("helper.ts")).toBe(false);
    expect(isAllowedLibFacetRootFile("user.test.ts")).toBe(false);
  });

  test("rejects a test at the lib root and points it at its module folder or srvkit", () => {
    for (const filename of ["cloud.signal.test.ts", "user.signal.spec.ts", "release.test.tsx"]) {
      expect(isAllowedLibFacetRootFile(filename)).toBe(false);
      expect(libFacetRootHintOf(filename)).toContain("lib/<model>/<model>.signal.test.ts");
      expect(libFacetRootHintOf(filename)).toContain("srvkit/");
    }
    expect(libFacetRootHintOf("helper.ts")).toBeNull();
  });
});

describe("module test target", () => {
  test("names the module file a test covers", () => {
    expect(moduleTestTargetOf("chatMessage.signal.test.ts")).toBe("chatMessage.signal.ts");
    expect(moduleTestTargetOf("chatMessage.signal.spec.ts")).toBe("chatMessage.signal.ts");
    expect(moduleTestTargetOf("ChatMessage.Zone.test.tsx")).toBe("ChatMessage.Zone.tsx");
    expect(moduleTestTargetOf("ChatMessage.Zone.ui.test.tsx")).toBe("ChatMessage.Zone.tsx");
    expect(moduleTestTargetOf("chatMessage.trim.signal.test.ts")).toBe("chatMessage.trim.signal.ts");
  });

  test("leaves a file that is not a test alone", () => {
    expect(moduleTestTargetOf("chatMessage.signal.ts")).toBeNull();
    expect(moduleTestTargetOf("chatMessage.testing.ts")).toBeNull();
  });
});

const templatesDir = path.join(import.meta.dir, "..", "templates");

type TsConfig = { references?: { path: string }[] };

const loadRootTemplate = async (dir: string): Promise<TsConfig> =>
  JSON.parse(await Bun.file(path.join(templatesDir, dir, "tsconfig.json.template")).text());

const templateDirsWithRootTsconfig = async (): Promise<string[]> => {
  const entries = await readdir(templatesDir, { withFileTypes: true });
  const dirs: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (await Bun.file(path.join(templatesDir, entry.name, "tsconfig.json.template")).exists()) dirs.push(entry.name);
  }
  return dirs.sort((a, b) => a.localeCompare(b));
};

describe("cli root tsconfig templates vs workspace scan allowlists", () => {
  test("only the app and libRoot root templates may declare references", async () => {
    const dirs = await templateDirsWithRootTsconfig();
    for (const dir of ["app", "libRoot", "pkgRoot", "workspaceRoot"]) expect(dirs).toContain(dir);
    for (const dir of dirs) {
      const tsconfig = await loadRootTemplate(dir);
      if (!tsconfig.references) continue;
      expect(["app", "libRoot"], `${dir} template declares references`).toContain(dir);
    }
  });

  test("app template references stay inside appRootAllowedFiles", async () => {
    const tsconfig = await loadRootTemplate("app");
    for (const reference of tsconfig.references ?? []) {
      const filename = path.basename(reference.path);
      expect(appRootAllowedFiles.has(filename), `app template references "${reference.path}"`).toBe(true);
    }
  });

  test("libRoot template references stay inside libRootAllowedFiles", async () => {
    const tsconfig = await loadRootTemplate("libRoot");
    for (const reference of tsconfig.references ?? []) {
      const filename = path.basename(reference.path);
      expect(libRootAllowedFiles.has(filename), `libRoot template references "${reference.path}"`).toBe(true);
    }
  });

  test("pkgRoot and workspaceRoot templates declare no references", async () => {
    for (const dir of ["pkgRoot", "workspaceRoot"]) {
      const tsconfig = await loadRootTemplate(dir);
      expect(tsconfig.references, `${dir} template must not declare references`).toBeUndefined();
    }
  });
});

describe("workspace .gitignore template", () => {
  test("keeps the cache of a type check run on any tsconfig out of git", async () => {
    const root = await makeTempRoot();
    await Bun.write(
      path.join(root, ".gitignore"),
      Bun.file(path.join(devkitRoot, "templates/workspaceRoot/.gitignore.template")),
    );
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const caches = ["apps/demo/tsconfig.bun-check.tsbuildinfo", "libs/demo/tsconfig.spec.tsbuildinfo"];
    const { stdout } = Bun.spawnSync(["git", "check-ignore", ...caches, "apps/demo/tsconfig.json"], { cwd: root });
    expect(stdout.toString().trim().split("\n")).toEqual(caches);
  });
});

describe("syncRule guideline", () => {
  test("names every root file and folder the allowlists admit, and every lib/ root file", async () => {
    const text = await Prompter.getInstruction("syncRule");
    const named = new Set([...text.matchAll(/`([^`\s]+)`/g)].map((match) => match[1]));
    const admitted = [
      ...appRootAllowedFiles,
      ...appRootAllowedDirs,
      ...libRootAllowedFiles,
      ...libRootAllowedDirs,
      ...libFacetRootAllowedFiles,
    ];
    expect(admitted.filter((name) => !named.has(name))).toEqual([]);
  });
});
