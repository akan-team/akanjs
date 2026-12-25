import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { AkanContextAnalyzer } from "@akanjs/devkit/context/akanContext";
import { AppExecutor, ModuleExecutor, type SysExecutor } from "@akanjs/devkit/executors";
import { ThemeValidator } from "@akanjs/devkit/frontendBuild/themeValidator";
import { AkanQualityScanner } from "@akanjs/devkit/quality/qualityScanner";
import taskSignalTemplate from "@akanjs/devkit/templates/appSample/lib/task/task.signal";
import guardsTemplate from "@akanjs/devkit/templates/appSample/srvkit/guards";
import internalArgsTemplate from "@akanjs/devkit/templates/appSample/srvkit/internalArgs";
import facetIndex from "@akanjs/devkit/templates/facetIndex/index";
import { isolateEnv, makeCliTempWorkspace, tempDirs, tempRoots, writeText } from "@akanjs/devkit/test/testHelpers";
import { ModuleLayout } from "@akanjs/devkit/workspace/moduleLayout";
import { Glob } from "bun";
import { ModuleRunner } from "../module/module.runner";

const sampleRoot = path.join(import.meta.dir, "../../devkit/templates/appSample");
const facets = ["ui", "webkit", "srvkit", "common", "plugin"].filter((facet) =>
  existsSync(path.join(sampleRoot, facet)),
);

const sampleFilenames = async (facet: string) => {
  const templates = [...new Glob("*.{ts,tsx}").scanSync({ cwd: path.join(sampleRoot, facet) })];
  return await Promise.all(
    templates.map(async (template) => {
      const { default: getContent } = await import(path.join(sampleRoot, facet, template));
      return (await getContent(null, { appName: "myapp" })).filename as string;
    }),
  );
};

describe("appSample", () => {
  const makeRoot = tempDirs("akan-app-sample-");

  test("the generated barrel of each facet exports every file the sample writes into it", async () => {
    const root = await makeRoot();
    const exec = {
      exists: async () => true,
      getFacetIndex: async (facet: string) => await ModuleLayout.facetIndexOf(path.join(root, facet)),
    };
    for (const facet of facets) {
      const filenames = await sampleFilenames(facet);
      if (!filenames.length) continue;
      await Promise.all(filenames.map((filename) => writeText(path.join(root, facet, filename), "export {};\n")));
      const barrel = await facetIndex(null, {}, { exec: exec as unknown as SysExecutor, facet });
      for (const filename of filenames)
        expect(barrel?.content ?? "").toContain(`export * from "./${filename.replace(/\.tsx?$/, "")}";`);
    }
  });

  describe("task writes", () => {
    isolateEnv();
    const track = tempRoots();

    test("are open to guests only while the app runs locally or under test", async () => {
      const { root } = track(await makeCliTempWorkspace());
      const guardsPath = path.join(root, "guards.ts");
      await writeText(guardsPath, guardsTemplate(null, { appName: "myapp" }).content);
      await writeText(path.join(root, "internalArgs.ts"), internalArgsTemplate(null, { appName: "myapp" }).content);
      const { LocalOrSignedIn } = (await import(guardsPath)) as {
        LocalOrSignedIn: new () => { canPass: (context: unknown) => boolean };
      };
      const contextOf = (account: unknown) => ({ get: () => account });
      const passes = (environment: string, account: unknown) => {
        process.env.AKAN_PUBLIC_ENV = environment;
        return new LocalOrSignedIn().canPass(contextOf(account));
      };
      const guest = { appName: "myapp", environment: "main" };

      expect(passes("local", guest)).toBe(true);
      expect(passes("testing", undefined)).toBe(true);
      for (const environment of ["debug", "develop", "main"]) {
        expect(passes(environment, guest)).toBe(false);
        expect(passes(environment, { self: { id: "user-1" } })).toBe(true);
      }
      const signal = taskSignalTemplate(null, { appName: "myapp" });
      expect(signal).toContain('import { LocalOrSignedIn } from "@apps/myapp/srvkit";');
      expect(signal).toContain("cru: LocalOrSignedIn");
      expect(signal).not.toMatch(/mutation\(cnst\.Task, \{ guards: \[Public\] \}\)/);
    });
  });

  describe("in the first app", () => {
    const track = tempRoots();
    const scaffold = async ({ sample }: { sample: boolean }) => {
      const { root, workspace } = track(await makeCliTempWorkspace());
      const app = { basePath: "apps/myapp", dict: { appName: "myapp" }, options: { libs: [] } };
      await workspace.applyTemplate({ ...app, template: "app" });
      if (sample) await workspace.applyTemplate({ ...app, template: "appSample", overwrite: true });
      const appRoot = path.join(root, "apps/myapp");
      const files = [...new Glob("**/*").scanSync({ cwd: appRoot })]
        .map((file) => file.replaceAll(path.sep, "/"))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { workspace, appRoot, files, read: (file: string) => readFile(path.join(appRoot, file), "utf8") };
    };
    const tokenNamesOf = (css: string) =>
      Object.fromEntries(
        Object.entries(ThemeValidator.parseThemeTokens(css)).map(([scope, tokens]) => [scope, Object.keys(tokens)]),
      );
    const fontFilesOf = (layout: string) =>
      [...layout.matchAll(/src: "\/(fonts\/[\w-]+\.woff2)"/g)].map(([, src]) => `public/${src}`);
    const typographyOf = (css: string) => css.slice(css.indexOf("/* Typography:"));

    test("is left out entirely: the app gets a plain home, Pretendard with the typography, and the theme tokens alone", async () => {
      const { files, read } = await scaffold({ sample: false });
      const css = await read("page/styles.css");
      const frameworkCss = await readFile(Bun.resolveSync("akanjs/ui/styles.css", import.meta.dir), "utf8");
      const fontFiles = fontFilesOf(await read("page/_layout.tsx"));

      expect(fontFiles).toHaveLength(4);
      expect(files.filter((file) => /^(page|public|ui)\//.test(file))).toEqual(
        [
          "page/_index.tsx",
          "page/_layout.tsx",
          "page/styles.css",
          "public/apple-touch-icon.png",
          "public/favicon.ico",
          ...fontFiles,
        ].sort(),
      );
      expect(await read("page/_index.tsx")).not.toContain("@apps/myapp/ui");
      expect(tokenNamesOf(css)).toEqual(tokenNamesOf(frameworkCss));
      expect(new ThemeValidator().validate(css)).toEqual([]);
      expect(css).not.toMatch(/@(utility|keyframes)\b/);
      expect(typographyOf(css)).toContain("--text-xs--letter-spacing: -0.03em;");
      expect(typographyOf(css)).toContain("--text-9xl--line-height: 1.5;");
    });

    test("is left out of the workspace scripts too: none names a module the app lacks, or runs a scaffold or workflow", async () => {
      const { root, workspace } = track(await makeCliTempWorkspace());
      const dict = { repoName: "repo", appName: "myapp", serveDomain: "localhost", owner: "" };
      await workspace.applyTemplate({ basePath: ".", template: "workspaceRoot", dict, overwrite: true });
      await workspace.applyTemplate({ basePath: "apps/myapp", template: "app", dict, options: { libs: [] } });
      const { scripts } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as {
        scripts: Record<string, string>;
      };
      const lib = path.join(root, "apps/myapp/lib");
      const hasModule = (module: string) =>
        existsSync(path.join(lib, module)) || existsSync(path.join(lib, `_${module}`));
      const scriptsWhere = (broken: (command: string) => boolean) =>
        Object.entries(scripts)
          .filter(([, command]) => broken(command))
          .map(([name]) => name);

      expect(scripts).toHaveProperty("dev", "akan start");
      expect(
        scriptsWhere((command) =>
          [...command.matchAll(/--module[= ](\w+)/g)].some(([, module = ""]) => !hasModule(module)),
        ),
      ).toEqual([]);
      expect(
        scriptsWhere((command) => /\bakan (create-[\w-]+|add-[\w-]+|workflow (plan|apply))\b/.test(command)),
      ).toEqual([]);
    }, 30_000);

    test("brings the demo home, its jelly theme and button, and every font face its layout declares", async () => {
      const { files, read } = await scaffold({ sample: true });
      const fontFiles = fontFilesOf(await read("page/_layout.tsx"));

      expect(fontFiles).toHaveLength(9);
      expect(files).toEqual(
        expect.arrayContaining([
          ...fontFiles,
          "page/_overrides.tsx",
          "public/jelly/star.webp",
          "public/jelly/sugar.webp",
          "public/logo.png",
          "ui/Recipe/index.ts",
          "ui/Recipe/jellyButton.ts",
        ]),
      );
      expect(await read("page/_index.tsx")).toContain('href="/task"');
      expect(await read("page/styles.css")).toContain("@utility jelly {");
    });

    test("keeps the plain app's typography in the sample's styles.css, which replaces it", async () => {
      const plain = await (await scaffold({ sample: false })).read("page/styles.css");
      const sample = await (await scaffold({ sample: true })).read("page/styles.css");

      expect(sample).toContain(typographyOf(plain).trimEnd());
    });

    test("passes the workspace's own quality scan, and so do a plain app, a new module and a new service", async () => {
      for (const sample of [true, false]) {
        const { workspace } = await scaffold({ sample });
        const dict = { repoName: "repo", appName: "myapp", serveDomain: "localhost", owner: "" };
        await workspace.applyTemplate({ basePath: ".", template: "workspaceRoot", dict, overwrite: true });
        const app = AppExecutor.from(workspace, "myapp");
        await app.scan();
        await new ModuleRunner().createModuleTemplate(ModuleExecutor.from(app, "photo"));
        await new ModuleRunner().createService(ModuleExecutor.from(app, "_mail"));

        const { warnings } = await new AkanQualityScanner().scan(workspace.workspaceRoot);

        expect(warnings.map(({ rule, file, line }) => `${rule} ${file}:${line}`)).toEqual([]);
      }
    });

    test("gives doctor no missing label for a field its constants suggest only in a comment, and one for a real field whose label is commented out", async () => {
      const { workspace, appRoot, read } = await scaffold({ sample: true });
      const missingLabels = async () =>
        (await AkanContextAnalyzer.doctor(workspace, { strict: true })).diagnostics
          .filter((diagnostic) => diagnostic.code === "dictionary-label-missing")
          .map((diagnostic) => diagnostic.message);

      const constant = await read("lib/task/task.constant.ts");
      await writeText(
        path.join(appRoot, "lib/task/task.constant.ts"),
        `${constant}\n// Later in TaskInput:\n//  - priority: field(TaskPriority, { default: "medium" })\n`,
      );
      expect(await missingLabels()).toEqual([]);

      const dictionary = await read("lib/task/task.dictionary.ts");
      await writeText(
        path.join(appRoot, "lib/task/task.dictionary.ts"),
        dictionary.replace(/^ {4}due: /m, "    // due: "),
      );
      expect(await missingLabels()).toEqual(["Dictionary labels for myapp:task.due were not found."]);
    });
  });
});
