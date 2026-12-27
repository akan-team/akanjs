import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RouteJsBudget } from "@akanjs/devkit/app/routeJsBudget";
import { AkanContextAnalyzer } from "@akanjs/devkit/context/akanContext";
import { LibExecutor } from "@akanjs/devkit/executors";
import { FmtConfig } from "@akanjs/devkit/lint/fmtConfig";
import { Linter } from "@akanjs/devkit/lint/linter";
import { UnreadSignalNames } from "@akanjs/devkit/routeAnalysis/unreadSignalNames";
import { createTempApp, createTempPackage, TestFolders, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { TypecheckFailure } from "@akanjs/devkit/typecheck/typecheckFailure";
import { VerifyComments } from "@akanjs/devkit/verify/verifyComments";
import { VerifyDiagnostics } from "@akanjs/devkit/verify/verifyDiagnostics";
import { ApplicationRunner } from "../application/application.runner";
import { WorkspaceRunner } from "../workspace/workspace.runner";
import { VerifyDrivers } from "./verifyDrivers";
import { VerifyPipeline } from "./verifyPipeline";
import { VerifyReport } from "./verifyReport";
import { VerifyScope } from "./verifyScope";
import { VerifyServerStart } from "./verifyServerStart";

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const roots: string[] = [];
const spies: { mockRestore: () => void }[] = [];

afterEach(async () => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

//? The repository's node_modules holds `@akanjs/devkit`, which the lint config imports.
const linted = async (root: string) => {
  roots.push(root);
  await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"));
  await writeText(
    path.join(root, Linter.configFile),
    'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.compose(akan.base, akan.typeAware);\n',
  );
  await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
};

//? A sync writes the server of a real app, which loads akanjs: a temporary workspace has none to resolve.
const serverStarts = () => {
  const check = spyOn(VerifyServerStart, "check").mockResolvedValue([]);
  spies.push(check);
  return check;
};

const brokenPackage = async () => {
  const { root, workspace } = await createTempPackage("@sample/tool");
  await linted(root);
  const dir = path.join(root, "pkgs/@sample/tool");
  await writeJson(path.join(dir, "tsconfig.json"), {
    compilerOptions: { strict: true, noEmit: true, types: [], target: "esnext", module: "esnext" },
    include: ["index.ts"],
  });
  await writeText(path.join(dir, "index.ts"), 'export const port: number = "8282";\nexport const ok = 1\n');
  return { root, workspace };
};

//? TypeScript 6 infers the item's literal union here, and TypeScript 7 falls back to the constraint.
const refusedByTypeScript7 = `type Platform = "android" | "linux";
type Items<I> = { label: string; value: I; disabled?: boolean }[] | readonly I[] | I[];
interface Choice<I, Nullable extends boolean> {
  items: Items<I>;
  value: I | null;
  nullable?: Nullable;
  onChange: (value: Nullable extends true ? I | null : I) => void;
}
const choose = <I extends string | number | boolean | null, Nullable extends boolean = false>(
  choice: Choice<I, Nullable>,
) => choice;
export const chooser = (platforms: Platform[], platform: Platform | null, set: (value: Platform | null) => void) =>
  choose({ items: platforms.map((value) => ({ label: value, value })), value: platform, onChange: set });
`;

describe("VerifyPipeline", () => {
  test("runs at most four targets at once, fewer on a machine with under 16 GiB of memory", () => {
    const gib = 2 ** 30;
    expect(VerifyPipeline.concurrencyOf(16, 64 * gib)).toBe(4);
    expect(VerifyPipeline.concurrencyOf(2, 64 * gib)).toBe(2);
    expect(VerifyPipeline.concurrencyOf(16, 8 * gib)).toBe(2);
    expect(VerifyPipeline.concurrencyOf(16, 6 * gib)).toBe(1);
  });

  test("lints with fixes and typechecks a package with tsc under AKAN_TYPECHECKER=tsc, one line per problem, from a cache outside it", async () => {
    const { root, workspace } = await brokenPackage();
    const scope = VerifyScope.resolve([{ code: " M", file: "pkgs/@sample/tool/index.ts" }], {
      apps: [],
      libs: [],
      pkgs: ["@sample/tool"],
    });
    const shellChecker = process.env.AKAN_TYPECHECKER;
    process.env.AKAN_TYPECHECKER = "tsc";
    try {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);

      expect(result.ok).toBe(false);
      expect(Object.fromEntries(result.steps.map((step) => [step.name, step.status]))).toEqual({
        lint: "pass",
        typecheck: "fail",
      });
      expect(result.steps.find((step) => step.name === "lint")?.fixed).toBe(1);
      expect(await Bun.file(path.join(root, "pkgs/@sample/tool/index.ts")).text()).toContain("export const ok = 1;");
      expect(VerifyReport.text(result).split("\n").slice(1)).toEqual([
        "pkgs/@sample/tool/index.ts:1:14 TS2322 Type 'string' is not assignable to type 'number'.",
      ]);
      expect(await Bun.file(path.join(root, ".akan/typecheck/pkgs/@sample/tool/tsconfig.tsbuildinfo")).exists()).toBe(
        true,
      );

      await writeText(path.join(root, "pkgs/@sample/tool/index.ts"), "export const port: number = 8282;\n");
      const fixed = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);
      expect(fixed.steps.find((step) => step.name === "typecheck")?.status).toBe("pass");
    } finally {
      if (shellChecker === undefined) delete process.env.AKAN_TYPECHECKER;
      else process.env.AKAN_TYPECHECKER = shellChecker;
    }
  }, 60_000);

  test("passes a workspace that names no checker on what tsc passes, naming what bun check alone refuses", async () => {
    const { root, workspace } = await brokenPackage();
    await writeText(path.join(root, "pkgs/@sample/tool/index.ts"), refusedByTypeScript7);
    const scope = VerifyScope.resolve([{ code: " M", file: "pkgs/@sample/tool/index.ts" }], {
      apps: [],
      libs: [],
      pkgs: ["@sample/tool"],
    });
    const shellChecker = process.env.AKAN_TYPECHECKER;
    delete process.env.AKAN_TYPECHECKER;
    try {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);

      expect(result.ok).toBe(true);
      expect(VerifyReport.text(result).split("\n").slice(1)).toEqual([
        expect.stringMatching(
          /^package\.json warning akan\.typechecker tsc passes .*"typechecker": "tsc" }.*package\.json$/,
        ),
        expect.stringMatching(/^pkgs\/@sample\/tool\/index\.ts:\d+:\d+ warning TS2322 .*Platform \| null/),
      ]);
    } finally {
      if (shellChecker !== undefined) process.env.AKAN_TYPECHECKER = shellChecker;
    }
  }, 60_000);

  test("typechecks a package with bun check under AKAN_TYPECHECKER=bun, reporting the same line from a state of its own", async () => {
    const { root, workspace } = await brokenPackage();
    const scope = VerifyScope.resolve([{ code: " M", file: "pkgs/@sample/tool/index.ts" }], {
      apps: [],
      libs: [],
      pkgs: ["@sample/tool"],
    });
    const shellChecker = process.env.AKAN_TYPECHECKER;
    process.env.AKAN_TYPECHECKER = "bun";
    try {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);

      expect(Object.fromEntries(result.steps.map((step) => [step.name, step.status]))).toEqual({
        lint: "pass",
        typecheck: "fail",
      });
      expect(VerifyReport.text(result).split("\n").slice(1)).toEqual([
        "pkgs/@sample/tool/index.ts:1:14 TS2322 Type 'string' is not assignable to type 'number'.",
      ]);
      const cacheDir = path.join(root, ".akan/typecheck/pkgs/@sample/tool");
      expect(await Bun.file(path.join(cacheDir, "tsconfig.bun-check.tsbuildinfo")).exists()).toBe(true);
      expect(await Bun.file(path.join(cacheDir, "tsconfig.tsbuildinfo")).exists()).toBe(false);

      await writeText(path.join(root, "pkgs/@sample/tool/index.ts"), "export const port: number = 8282;\n");
      const fixed = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);
      expect(fixed.steps.find((step) => step.name === "typecheck")?.status).toBe("pass");
    } finally {
      if (shellChecker === undefined) delete process.env.AKAN_TYPECHECKER;
      else process.env.AKAN_TYPECHECKER = shellChecker;
    }
  }, 60_000);

  test("runs the rules that need types, which a lint-only run leaves out, and fails a workspace with no lint config", async () => {
    const { root, workspace } = await brokenPackage();
    await writeText(
      path.join(root, "pkgs/@sample/tool/index.ts"),
      'const settle = async () => 1;\n\nexport const run = () => {\n  settle();\n  console.log("ran");\n};\n',
    );
    const scope = VerifyScope.resolve([{ code: " M", file: "pkgs/@sample/tool/index.ts" }], {
      apps: [],
      libs: [],
      pkgs: ["@sample/tool"],
    });
    const lintOf = async (lintOnly: boolean) => {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope, {
        lintOnly,
      });
      return result.diagnostics
        .filter((diagnostic) => diagnostic.step === "lint")
        .map(({ line, severity, code }) => `${line} ${severity} ${code}`)
        .sort((left, right) => left.localeCompare(right));
    };

    expect(await lintOf(false)).toEqual(["4 warning typescript/no-floating-promises", "5 error eslint/no-console"]);
    expect(await lintOf(true)).toEqual(["5 error eslint/no-console"]);

    await rm(path.join(root, Linter.configFile));
    const unconfigured = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);
    expect(unconfigured.steps.find((step) => step.name === "lint")?.status).toBe("fail");
    expect(VerifyReport.text(unconfigured)).toContain("akan repair lint");
  }, 60_000);

  test("lists an added comment on the first run and not on the next, unless asked to repeat", async () => {
    const { root, workspace } = await brokenPackage();
    const file = path.join(root, "pkgs/@sample/tool/index.ts");
    await writeText(file, "export const port: number = 8282;\n");
    const git = (...args: string[]) =>
      Bun.spawn(
        ["git", "-c", "user.email=dev@example.com", "-c", "user.name=dev", "-c", "commit.gpgsign=false", ...args],
        { cwd: root, stdout: "ignore", stderr: "ignore" },
      ).exited;
    await git("init", "-q");
    await git("add", "-A");
    await git("commit", "-q", "-m", "init");
    await writeText(file, "// the port\nexport const port: number = 8282;\n");
    const scope = VerifyScope.resolve([{ code: " M", file: "pkgs/@sample/tool/index.ts" }], {
      apps: [],
      libs: [],
      pkgs: ["@sample/tool"],
    });
    const linesOf = async (repeatComments?: boolean) => {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope, {
        repeatComments,
      });
      expect(result.ok).toBe(true);
      return VerifyReport.text(result).split("\n").slice(1);
    };
    const listed = `pkgs/@sample/tool/index.ts:1:1 warning akan.comment.added // the port fix: ${VerifyComments.fix}`;

    expect(await linesOf(false)).toEqual([listed]);
    expect(await linesOf(false)).toEqual([]);
    expect(await linesOf()).toEqual([listed]);
  }, 60_000);

  test("says that types went unchecked after a sync that failed, with a line for each page it refused", async () => {
    const { root, workspace } = await createTempApp("demo");
    await linted(root);
    for (const name of ["about", "team"])
      await writeText(
        path.join(root, `apps/demo/page/${name}.tsx`),
        "export default function Page() {\n  return null;\n}\n",
      );
    const scope = VerifyScope.resolve([{ code: "??", file: "apps/demo/page/about.tsx" }], {
      apps: ["demo"],
      libs: [],
      pkgs: [],
    });

    const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope);

    const [header, ...lines] = VerifyReport.text(result).split("\n");
    expect(header).toMatch(/sync 2 errors .* typecheck skipped · server skipped · build skipped/);
    expect(lines[0]).toStartWith("apps/demo/page/about.tsx ");
    expect(lines[1]).toStartWith("apps/demo/page/team.tsx ");
    expect(lines[1]).toContain(" route-convention apps/demo/page/team.tsx has no route chain as its default export");
  }, 60_000);

  test("renames a module file's #private methods and drops a legacy-class warning the app's CSS defines", async () => {
    const { root, workspace } = await createTempApp("demo");
    await linted(root);
    const service = "apps/demo/lib/post/post.service.ts";
    await writeText(
      path.join(root, service),
      "export class PostService {\n  #load() {\n    return 1;\n  }\n  run() {\n    return this.#load();\n  }\n}\n",
    );
    await writeText(path.join(root, "apps/demo/page/styles.css"), ".stat-value {\n  font-weight: 700;\n}\n");
    await writeText(
      path.join(root, "apps/demo/ui/Stat.tsx"),
      'export const Stat = () => <dd className="stat-value" />;\n',
    );
    const scope = VerifyScope.resolve(
      [service, "apps/demo/ui/Stat.tsx"].map((file) => ({ code: "??", file })),
      { apps: ["demo"], libs: [], pkgs: [] },
    );

    const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), new ApplicationRunner()).run(scope, {
      lintOnly: true,
    });

    expect(result.diagnostics.filter((diagnostic) => diagnostic.code.startsWith("akan/"))).toEqual([]);
    expect(await Bun.file(path.join(root, service)).text()).toBe(
      "export class PostService {\n  private load() {\n    return 1;\n  }\n  run() {\n    return this.load();\n  }\n}\n",
    );
    expect(result.steps.find((step) => step.name === "lint")?.fixed).toBe(1);
  }, 60_000);

  test("warns of a route over its JS budget or with no entry, which only akan build --check-budget fails on, and of a line that costs pages their split", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    const changed = "apps/demo/common/value.ts";
    await writeText(path.join(root, changed), "export const value = 1;\n");
    const budgetPath = path.join(root, "apps/demo", RouteJsBudget.fileName);
    await writeJson(budgetPath, { routeJsBrotliKB: { "/:lang": 120 } });
    const opened = { files: 0, brotliBytes: 0 };
    const { warnings } = await RouteJsBudget.check(
      [
        { routeId: "/:lang", files: 1, rawBytes: 300_000, brotliBytes: 128_000, opened },
        { routeId: "/:lang/new", files: 1, rawBytes: 3_000, brotliBytes: 1_000, opened },
      ],
      { mode: "report", app: "demo", budgetPath, source: "apps/demo/akan.budget.json", environment: "local" },
    );
    const builds: unknown[] = [];
    const applicationRunner = {
      typecheck: async () => [],
      build: async (_app: unknown, options: unknown) => {
        builds.push(options);
        return {
          artifactDir: root,
          routeJsWarnings: warnings,
          runtimeWarnings: [
            {
              file: "apps/demo/lib/note/note.store.ts",
              line: 12,
              message: "85 of 90 pages load every module's code and texts for this line, 226 KB more each: `patch`",
              fix: "spread it",
            },
          ],
        };
      },
    } as unknown as ApplicationRunner;
    const scope = VerifyScope.resolve([{ code: "??", file: changed }], { apps: ["demo"], libs: [], pkgs: [] });

    const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(scope);

    expect(builds).toEqual([{ verify: true }]);
    expect(result.ok).toBe(true);
    expect(result.steps.find((step) => step.name === "build")?.status).toBe("pass");
    expect(VerifyReport.text(result).split("\n").slice(1)).toEqual([
      "apps/demo/akan.budget.json warning akan.budget /:lang loads 128,000 bytes brotli, over its limit of 126,976; akan build --check-budget fails on it fix: shrink what the route loads, or raise its entry with akan build demo --raise-budget",
      "apps/demo/akan.budget.json warning akan.budget /:lang/new has no entry; akan build --check-budget fails on it fix: record it with akan build demo --update-budget",
      "apps/demo/lib/note/note.store.ts:12 warning akan.runtime.whole 85 of 90 pages load every module's code and texts for this line, 226 KB more each: `patch` fix: spread it",
    ]);
  }, 60_000);

  test("warns of the drivers of each app it verifies, which fails nothing", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    await writeText(path.join(root, "apps/demo/common/value.ts"), "export const value = 1;\n");
    const warning = VerifyDiagnostics.fromMessage("server", "bullmq 6.9.2 is newer", VerifyDrivers.code);
    const found = spyOn(VerifyDrivers, "found").mockResolvedValue([{ ...warning, severity: "warning" }]);
    spies.push(found);
    const scope = VerifyScope.resolve([{ code: "??", file: "apps/demo/common/value.ts" }], {
      apps: ["demo"],
      libs: [],
      pkgs: [],
    });
    const applicationRunner = { typecheck: async () => [] } as unknown as ApplicationRunner;

    const pipeline = new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner);
    const result = await pipeline.run(scope, { build: false });

    expect(found.mock.calls.map(([apps]) => apps.map(({ name }) => name))).toEqual([["demo"]]);
    expect(result.ok).toBe(true);
    expect(result.diagnostics.map(({ code }) => code)).toEqual([VerifyDrivers.code]);
  }, 60_000);

  test("warns of a changed component's class that the app's stylesheet makes no CSS of", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    await writeText(path.join(root, "apps/demo/page/styles.css"), '@import "tailwindcss";\n');
    const changed = "apps/demo/ui/Photo.tsx";
    const source = 'export const Photo = () => <img alt="" className="aspect-1 w-full" />;\n';
    await writeText(path.join(root, changed), source);
    await writeText(path.join(root, "apps/demo/ui/Untouched.tsx"), source.replace("Photo", "Untouched"));
    const applicationRunner = {
      typecheck: async () => [],
      build: async () => ({ artifactDir: path.join(root, "dist/none") }),
    } as unknown as ApplicationRunner;
    const scope = VerifyScope.resolve([{ code: "??", file: changed }], { apps: ["demo"], libs: [], pkgs: [] });

    const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(scope);

    expect(VerifyReport.text(result).split("\n").slice(1)).toEqual([
      'apps/demo/ui/Photo.tsx:1:50 warning akan.style.no-css "aspect-1" reads as a Tailwind class, but apps/demo makes no CSS of it fix: correct the name, declare its token in page/styles.css, or drop it',
    ]);
  }, 60_000);

  test.each([
    ["warns of an endpoint a branch took from the installed builds of a native app", "{ native: {} }", 1],
    ["says nothing of the endpoints of an app that declares no native", "{}", 0],
  ])(
    "%s",
    async (_, config, count) => {
      const { root, workspace } = await createTempApp("demo");
      serverStarts();
      await linted(root);
      const changed = "apps/demo/lib/_pay/pay.signal.ts";
      const signalOf = (name: string) => `import { endpoint, Public } from "akanjs/signal";

export class PayEndpoint extends endpoint(srv.pay, ({ mutation }) => ({
  ${name}: mutation(Boolean, { guards: [Public] }).exec(() => true),
})) {}
`;
      await writeText(path.join(root, "apps/demo/akan.config.ts"), `export default ${config};\n`);
      await writeText(path.join(root, changed), signalOf("holdInvoice"));
      const git = (...args: string[]) =>
        Bun.spawnSync(["git", "-c", "user.email=dev@example.com", "-c", "user.name=dev", ...args], { cwd: root });
      git("init", "-q", "-b", "main");
      git("add", "apps");
      expect(git("-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "release").exitCode).toBe(0);
      await writeText(path.join(root, changed), signalOf("pauseInvoice"));
      const runner = { typecheck: async () => [], build: async () => ({ artifactDir: root }) };
      const scope = VerifyScope.resolve([{ code: " M", file: changed }], { apps: ["demo"], libs: [], pkgs: [] });
      const linesOf = async (lintOnly: boolean) => {
        const pipeline = new VerifyPipeline(workspace, new WorkspaceRunner(), runner as unknown as ApplicationRunner);
        const text = VerifyReport.text(await pipeline.run(scope, { lintOnly }));
        return text.split("\n").filter((line) => line.includes("old-build"));
      };

      expect(await linesOf(false)).toEqual(
        [
          `${changed}:4 warning akan.endpoint.old-build installed builds of demo may still call fetch.holdInvoice, which is gone fix: keep it beside the new one, marked \`@deprecated\`, until the request log shows no call of it`,
        ].slice(0, count),
      );
      expect(await linesOf(true)).toEqual([]);
    },
    60_000,
  );

  test("a native folder that cannot be read is a line of the report, for an app that has a native section", async () => {
    serverStarts();
    const applicationRunner = { typecheck: async () => [] } as unknown as ApplicationRunner;
    const nativeLinesOf = async (config: string) => {
      const { root, workspace } = await createTempApp("demo");
      await linted(root);
      const changed = "apps/demo/common/value.ts";
      await writeText(path.join(root, changed), "export const value = 1;\n");
      await writeText(path.join(root, "apps/demo/akan.config.ts"), `export default { ${config} };\n`);
      await writeText(path.join(root, "apps/demo/native/helpers/notes.md"), "notes");
      const scope = VerifyScope.resolve([{ code: "??", file: changed }], { apps: ["demo"], libs: [], pkgs: [] });
      const { diagnostics } = await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(scope, {
        build: false,
      });
      return diagnostics.filter(({ step }) => step === "native").map(({ message }) => message);
    };

    expect(await nativeLinesOf("")).toEqual([]);
    expect(await nativeLinesOf("native: {}")).toEqual([
      expect.stringContaining("apps/demo/native/helpers has no native-plugin.json"),
    ]);
  }, 60_000);

  test("names a changed signal file no build can read the names of once, whether or not a build says it too", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    const changed = "apps/demo/lib/note/note.signal.ts";
    await writeText(
      path.join(root, changed),
      "const list = () => ({});\nexport class NoteSlice extends slice(srv.note, { guards: {} }, list) {}\n",
    );
    const [warning] = UnreadSignalNames.inText({
      file: changed,
      text: await Bun.file(path.join(root, changed)).text(),
    });
    const applicationRunner = {
      typecheck: async () => [],
      build: async () => ({ artifactDir: root, runtimeWarnings: [warning] }),
    } as unknown as ApplicationRunner;
    const scope = VerifyScope.resolve([{ code: "??", file: changed }], { apps: ["demo"], libs: [], pkgs: [] });

    const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(scope);

    expect(result.diagnostics.filter(({ code }) => code === "akan.runtime.whole")).toMatchObject([
      { step: "lint", file: changed, line: 2, severity: "warning", message: expect.stringContaining("kept in `list`") },
    ]);
  }, 60_000);

  test("warns of a stored field that changed with no migration, for a lib's model once per app that uses it", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    const constantOf = (fields: string) => `import { via } from "akanjs/constant";

export class MemberInput extends via((field) => ({
  ${fields}
})) {}

export class MemberObject extends via(MemberInput, (field) => ({})) {}

export class LightMember extends via(MemberObject, ["id"] as const, (resolve) => ({})) {}

export class Member extends via(MemberObject, LightMember, (resolve) => ({})) {}
`;
    const changed = "libs/util/lib/member/member.constant.ts";
    await writeText(path.join(root, changed), constantOf("nick: field(String),"));
    await writeText(path.join(root, "apps/demo/main.ts"), 'import { util } from "@libs/util";\nutil();\n');
    await writeText(path.join(root, "libs/util/index.ts"), "export const util = () => undefined;\n");
    await writeJson(path.join(root, "libs/util/package.json"), { name: "util", version: "1.0.0", dependencies: {} });
    await writeJson(path.join(root, "libs/util/tsconfig.json"), {});
    await writeText(path.join(root, "libs/util/akan.config.ts"), "export default {};\n");
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.email=dev@example.com", "-c", "user.name=dev", ...args], { cwd: root });
    git("init", "-q", "-b", "main");
    git("add", "apps", "libs");
    expect(git("-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "release").exitCode).toBe(0);
    await writeText(path.join(root, changed), constantOf("alias: field(String),"));
    const runner = { typecheck: async () => [], typecheckLibrary: async () => [] };
    const scope = VerifyScope.resolve([{ code: " M", file: changed }], { apps: ["demo"], libs: ["util"], pkgs: [] });
    const linesOf = async (lintOnly: boolean) =>
      VerifyReport.text(
        await new VerifyPipeline(workspace, new WorkspaceRunner(), runner as unknown as ApplicationRunner).run(scope, {
          lintOnly,
        }),
      )
        .split("\n")
        .filter((line) => line.includes("akan.migration"));

    expect(await linesOf(false)).toEqual([
      `${changed}:4 warning akan.migration.missing Member.nick is gone and alias is new: stored rows keep the old name fix: if renamed, akan create-migration renameMemberNick demo`,
    ]);
    expect(await linesOf(true)).toEqual([]);

    await writeText(path.join(root, "apps/demo/script/migration/202601010000_renameMemberNick.ts"), "export {};\n");
    expect(await linesOf(false)).toEqual([]);
  }, 60_000);

  test("warns of a changed method whose save can lose a write or whose filter reaches every row, with what to write instead", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    const service = "apps/demo/lib/order/order.service.ts";
    await writeText(
      path.join(root, "apps/demo/lib/order/order.constant.ts"),
      "export class OrderInput extends via((field) => ({ tags: field([String]) })) {}\n",
    );
    await writeText(
      path.join(root, "apps/demo/lib/order/order.document.ts"),
      `export class Order extends by(cnst.Order) {
  process() {
    if (this.status !== "active") throw new Err("order.error.notActive");
    this.status = "processing";
    return this;
  }
}
`,
    );
    await writeText(
      path.join(root, service),
      `export class OrderService extends serve(db.order, () => ({})) {
  async processOrder(orderId: string) {
    const order = await this.getOrder(orderId);
    return await order.process().save();
  }
  async untagged(tag: string) {
    return await this.orderModel.Order.find({ tags: q.ne(tag) });
  }
}
`,
    );
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.email=dev@example.com", "-c", "user.name=dev", ...args], { cwd: root });
    git("init", "-q", "-b", "main");
    const commit = ["-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "--allow-empty", "-m", "release"];
    expect(git(...commit).exitCode).toBe(0);
    const runner = {
      typecheck: async () => [],
      build: async () => ({ artifactDir: root, runtimeWarnings: [] }),
    };
    const scope = VerifyScope.resolve([{ code: "??", file: service }], { apps: ["demo"], libs: [], pkgs: [] });

    const result = await new VerifyPipeline(
      workspace,
      new WorkspaceRunner(),
      runner as unknown as ApplicationRunner,
    ).run(scope);

    expect(
      VerifyReport.text(result)
        .split("\n")
        .filter((line) => /akan\.(?:save|query)/.test(line)),
    ).toEqual([
      `${service}:4 warning akan.save.lost-write order.process() checks status before it writes it, so of two at once one is lost fix: this.changeOrder(orderId, (order) => order.process())`,
      `${service}:7 warning akan.query.list-equal tags is a list, and q.ne(tag) compares the whole of it with one value, which matches every row fix: q.not({ tags: q.has(tag) })`,
    ]);
  }, 60_000);

  test("warns of a required date that the app's new form saves without a word", async () => {
    const { root, workspace } = await createTempApp("demo");
    serverStarts();
    await linted(root);
    const constant = "apps/demo/lib/visit/visit.constant.ts";
    const fields = "  title: field(String),\n  dueAt: field(Date),\n";
    await writeText(path.join(root, constant), `export class VisitInput extends via((field) => ({\n${fields}})) {}\n`);
    await writeText(path.join(root, "apps/demo/ui/Add.tsx"), "<Model.New slice={fetch.slice.visit} />;\n");
    const runner = { typecheck: async () => [], build: async () => ({ artifactDir: root }) };
    const scope = VerifyScope.resolve([{ code: "??", file: constant }], { apps: ["demo"], libs: [], pkgs: [] });
    const pipeline = new VerifyPipeline(workspace, new WorkspaceRunner(), runner as unknown as ApplicationRunner);

    const lines = VerifyReport.text(await pipeline.run(scope)).split("\n");
    expect(lines.filter((line) => line.includes("unchosen-date"))).toEqual([
      `${constant}:3:3 warning akan.form.unchosen-date no form of apps/demo shows the required date dueAt: Add.tsx saves a new visit with 1969-12-31 fix: show it with Field.Date, give it a default, or declare it .optional()`,
    ]);
  }, 60_000);

  test("fails a lib change through an unchanged app that uses the lib, even when its synced manifest is stale, typechecking that app without a build", async () => {
    const { root, workspace } = await createTempApp("demo");
    await linted(root);
    await writeText(
      path.join(root, "apps/demo/main.ts"),
      'import { port } from "@libs/util";\nexport const at: number = port;\n',
    );
    await writeJson(path.join(root, "apps/demo/akan.app.json"), { libDeps: [] });
    await writeJson(path.join(root, "libs/util/package.json"), { name: "util", version: "1.0.0", dependencies: {} });
    await writeJson(path.join(root, "libs/util/tsconfig.json"), {});
    await writeText(path.join(root, "libs/util/akan.config.ts"), "export default {};\n");
    await mkdir(path.join(root, "libs/util/lib/__scalar"), { recursive: true });
    const changed = "libs/util/index.ts";
    await writeText(path.join(root, changed), 'export const port = "8282";\n');
    const typechecked: string[] = [];
    const builds: unknown[] = [];
    let running = 0;
    let overlapped = 0;
    const typecheck = async (name: string) => {
      typechecked.push(name);
      running += 1;
      overlapped = Math.max(overlapped, running);
      await Bun.sleep(50);
      running -= 1;
    };
    const applicationRunner = {
      typecheck: async (app: { name: string }) => {
        await typecheck(app.name);
        throw new TypecheckFailure([
          {
            file: "apps/demo/main.ts",
            line: 2,
            col: 14,
            code: "TS2322",
            severity: "error",
            message: "Type 'string' is not assignable to type 'number'.",
          },
        ]);
      },
      typecheckLibrary: async (lib: { name: string }) => {
        await typecheck(lib.name);
        return [];
      },
      build: async (_app: unknown, options: unknown) => {
        builds.push(options);
        return {};
      },
    } as unknown as ApplicationRunner;
    const scope = VerifyScope.resolve([{ code: "??", file: changed }], { apps: ["demo"], libs: ["util"], pkgs: [] });

    const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(scope);

    expect(result.targets).toEqual(["util", "demo"]);
    expect(new Set(typechecked)).toEqual(new Set(["demo", "util"]));
    expect(overlapped).toBe(Math.min(2, VerifyPipeline.concurrencyOf(os.availableParallelism(), os.totalmem())));
    expect(builds).toEqual([]);
    expect(result.ok).toBe(false);
    expect(VerifyReport.text(result).split("\n").slice(1)).toEqual([
      "apps/demo/main.ts:2:14 TS2322 Type 'string' is not assignable to type 'number'.",
    ]);
  }, 60_000);

  test("asks each app of the scope whether its server starts, one that only uses the edited lib as well, and builds none that does not", async () => {
    const { root, workspace } = await createTempApp("demo");
    const check = serverStarts().mockResolvedValue([
      {
        step: "server",
        file: "apps/demo/server.ts",
        line: 0,
        col: 0,
        code: "akan.server.start",
        severity: "error",
        message: "The server of demo would not start: clash",
      },
    ]);
    await linted(root);
    await writeText(path.join(root, "apps/demo/main.ts"), 'export { port } from "@libs/util";\n');
    await writeJson(path.join(root, "libs/util/package.json"), { name: "util", version: "1.0.0", dependencies: {} });
    await writeJson(path.join(root, "libs/util/tsconfig.json"), {});
    await writeText(path.join(root, "libs/util/akan.config.ts"), "export default {};\n");
    await mkdir(path.join(root, "libs/util/lib/__scalar"), { recursive: true });
    await writeText(path.join(root, "libs/util/index.ts"), "export const port = 8282;\n");
    const builds: unknown[] = [];
    const applicationRunner = {
      typecheck: async () => [],
      typecheckLibrary: async () => [],
      build: async (_app: unknown, options: unknown) => builds.push(options),
    } as unknown as ApplicationRunner;
    const names = { apps: ["demo"], libs: ["util"], pkgs: [] };
    const run = async (file: string) =>
      await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(
        VerifyScope.resolve([{ code: "??", file }], names),
      );

    const lib = await run("libs/util/index.ts");
    const freshness = (await AkanContextAnalyzer.doctor(workspace)).generatedFilesFreshness;
    expect(freshness.status).toBe("fresh");
    expect(freshness.targets?.map(({ target }) => target)).toEqual(lib.targets.toSorted());
    expect(check.mock.calls.map(([app]) => app.name)).toEqual(["demo"]);
    expect(lib.ok).toBe(false);
    expect(VerifyReport.text(lib).split("\n").slice(1)).toEqual([
      "apps/demo/server.ts akan.server.start The server of demo would not start: clash",
    ]);

    const app = await run("apps/demo/main.ts");
    expect(Object.fromEntries(app.steps.map((step) => [step.name, step.status]))).toEqual({
      sync: "pass",
      lint: "pass",
      typecheck: "pass",
      server: "fail",
      build: "skip",
    });
    expect(builds).toEqual([]);
  }, 60_000);

  test("leaves a failed sync on record for the target it failed for, beside the ones that passed", async () => {
    const { root, workspace } = await createTempApp("demo");
    await linted(root);
    await writeText(path.join(root, "apps/demo/main.ts"), "export const port = 8282;\n");
    await writeJson(path.join(root, "libs/util/package.json"), { name: "util", version: "1.0.0", dependencies: {} });
    await writeJson(path.join(root, "libs/util/tsconfig.json"), {});
    await writeText(path.join(root, "libs/util/akan.config.ts"), "export default {};\n");
    await mkdir(path.join(root, "libs/util/lib/__scalar"), { recursive: true });
    const scan = spyOn(LibExecutor.prototype, "scan").mockRejectedValue(new Error("libs/util cannot be read"));
    const applicationRunner = { build: async () => ({}) } as unknown as ApplicationRunner;
    const changed = ["libs/util/index.ts", "apps/demo/main.ts"].map((file) => ({ code: "??", file }));
    try {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), applicationRunner).run(
        VerifyScope.resolve(changed, { apps: ["demo"], libs: ["util"], pkgs: [] }),
      );
      expect(result.steps.find((step) => step.name === "sync")?.status).toBe("fail");
    } finally {
      scan.mockRestore();
    }

    expect((await AkanContextAnalyzer.doctor(workspace)).generatedFilesFreshness).toMatchObject({
      status: "stale",
      message: expect.stringContaining("The last sync failed for util at "),
      refreshCommand: "akan sync util",
      targets: [
        { target: "demo", status: "fresh" },
        { target: "util", status: "stale" },
      ],
    });
  }, 60_000);
});
