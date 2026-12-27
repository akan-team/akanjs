import { describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, readlink, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { AkanAppConfig } from "../akanConfig";
import { DevGeneratedIndexSync } from "../frontendBuild/devGeneratedIndexSync";
import { FmtConfig } from "../lint/fmtConfig";
import {
  createTempApp,
  createTempLib,
  formatWithBun,
  isolateEnv,
  tempDirs,
  tempRoots,
  writeJson,
  writeText,
} from "../test/testHelpers";
import { RouteRuntimeReport } from "../transforms/routeRuntimeReport";
import { DevEnv } from "../workspace/devEnv";
import { AppInfo } from "../workspace/scanInfo";
import type { PackageJson } from "../workspace/types";
import { AppExecutor, CommandExecutionError, Executor, type LibExecutor, PkgExecutor, WorkspaceExecutor } from "./";

isolateEnv();
const makeTempRoot = tempDirs("akan-devkit-");
const trackRoot = tempRoots();

const PAGE_SOURCE = 'import { page } from "akanjs/client";\nexport default page().render(() => null);\n';

const rootPackageJson = (extra: Partial<PackageJson> = {}): PackageJson => ({
  name: "fixture",
  version: "1.0.0",
  description: "fixture",
  dependencies: {
    react: "19.0.0",
    "react-dom": "19.0.0",
    "react-server-dom-webpack": "19.0.0",
    lodash: "4.0.0",
  },
  devDependencies: {
    typescript: "6.0.0",
  },
  ...extra,
});

describe("executors module graph", () => {
  test("the executors barrel and each file beside it load first in a fresh process", async () => {
    const entries: string[] = [];
    for await (const file of new Bun.Glob("*.ts").scan({ cwd: import.meta.dir }))
      if (!/\.(test|fixture)\.ts$/.test(file)) entries.push(file);
    const failures = await Promise.all(
      entries.map(async (entry) => {
        const proc = Bun.spawn([process.execPath, "-e", `await import(${JSON.stringify(`./${entry}`)})`], {
          cwd: import.meta.dir,
          stdout: "ignore",
          stderr: "pipe",
        });
        const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
        return code === 0 ? null : `${entry}: ${stderr.split("\n").find((line) => line.includes("error:")) ?? stderr}`;
      }),
    );
    expect(entries.length).toBeGreaterThan(8);
    expect(failures.filter((failure) => failure !== null)).toEqual([]);
  });
});

describe("Executor filesystem helpers", () => {
  test("reports command failures with command context and captured output", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    const error = await exec
      .spawn(process.execPath, ["--eval", "console.error('spawn failed'); process.exit(7)"])
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CommandExecutionError);
    const { message } = error as CommandExecutionError;
    expect(message).toContain(`Command failed: ${process.execPath}`);
    expect(message).toContain(`cwd: ${root}`);
    expect(message).toContain("exit code: 7");
    expect(message).toContain("spawn failed");
  });

  test("does not wait for a process the command left behind, which still holds its output open", async () => {
    const exec = new Executor("fixture", await makeTempRoot());
    const left = 'Bun.spawn([process.execPath, "--eval", "await Bun.sleep(15_000)"], { stdout: "inherit" }).unref();';
    const started = performance.now();

    expect(await exec.spawn(process.execPath, ["--eval", `${left} console.log("done"); process.exit(0);`])).toBe(
      "done\n",
    );
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 20_000);

  test("reads output longer than one chunk without breaking the characters its ends cut", async () => {
    const exec = new Executor("fixture", await makeTempRoot());
    const text = "안녕".repeat(200_000);
    const written = await exec.spawn(process.execPath, ["--eval", 'process.stdout.write("안녕".repeat(200_000));']);
    expect(written === text).toBe(true);
  });

  test("reports inherited stdio command failures with a fallback message", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    const error = await exec
      .spawn(process.execPath, ["--eval", "process.exit(3)"], { stdio: "inherit" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CommandExecutionError);
    const { message } = error as CommandExecutionError;
    expect(message).toContain(`Command failed: ${process.execPath}`);
    expect(message).toContain(`cwd: ${root}`);
    expect(message).toContain("exit code: 3");
  });

  test("resolves paths and reads/writes files relative to cwd", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    expect(exec.getPath("nested/file.txt")).toBe(path.join(root, "nested/file.txt"));
    expect(exec.getPath("./relative.txt")).toBe(path.join(root, "relative.txt"));
    expect(exec.getPath(root)).toBe(root);

    await exec.mkdir("nested");
    await exec.writeFile("nested/file.txt", "hello");
    await exec.writeJson("nested/data.json", { ok: true });

    expect(await exec.exists("nested/file.txt")).toBe(true);
    expect(await exec.readFile("nested/file.txt")).toBe("hello");
    expect(await exec.readJson("nested/data.json")).toEqual({ ok: true });
    expect(await exec.readdir("nested")).toEqual(expect.arrayContaining(["file.txt", "data.json"]));

    const entries = await exec.getFilesAndDirs(".");
    expect(entries.dirs).toContain("nested");
  });

  test("lists a folder in name order, whatever order the filesystem keeps it in", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);
    for (const name of ["summary", "file", "banner", "_noti", "admin"]) await exec.mkdir(`lib/${name}`);
    for (const name of ["st.ts", "cnst.ts", "dict.ts"]) await exec.writeFile(`lib/${name}`, "");

    expect(await exec.readdir("lib")).toEqual([
      "_noti",
      "admin",
      "banner",
      "cnst.ts",
      "dict.ts",
      "file",
      "st.ts",
      "summary",
    ]);
    expect(await exec.getFilesAndDirs("lib")).toEqual({
      files: ["cnst.ts", "dict.ts", "st.ts"],
      dirs: ["_noti", "admin", "banner", "file", "summary"],
    });
    expect(await exec.getAllFiles("**/*", { cwd: exec.getPath("lib") })).toEqual(["cnst.ts", "dict.ts", "st.ts"]);
  });

  test("a refreshed tsconfig re-reads the config it extends", async () => {
    const root = await makeTempRoot();
    const appDir = path.join(root, "apps/demo");
    await writeJson(path.join(root, "tsconfig.json"), {
      compilerOptions: { target: "es2022", paths: { "@libs/*": ["libs/*"] } },
    });
    await writeJson(path.join(appDir, "tsconfig.json"), {
      extends: "../../tsconfig.json",
      compilerOptions: { target: "esnext" },
      references: [{ path: "../shared" }],
    });
    const exec = new Executor("fixture", appDir);
    expect(await exec.getTsConfig()).toEqual({
      extends: "../../tsconfig.json",
      compilerOptions: { target: "esnext", paths: { "@libs/*": ["libs/*"] } },
      references: [{ path: "../shared" }],
    });

    await writeJson(path.join(root, "tsconfig.json"), { compilerOptions: { target: "es2020" } });
    await writeJson(path.join(appDir, "tsconfig.json"), { extends: "../../tsconfig.json", compilerOptions: {} });
    const refreshed = { extends: "../../tsconfig.json", compilerOptions: { target: "es2020" } };
    expect(await exec.getTsConfig("tsconfig.json", { refresh: true })).toEqual(refreshed);
    expect(await new Executor("fixture", appDir).getTsConfig()).toEqual(refreshed);
  });

  test("applies CLI template files with dictionary replacement and overwrite control", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    const [created] = await exec.applyTemplate({
      basePath: "local",
      template: "localDev/docker-compose.yaml.template",
      dict: { repoName: "sample" },
    });
    expect(created?.filePath).toBe(path.join(root, "local/docker-compose.yaml"));
    expect(await readFile(path.join(root, "local/docker-compose.yaml"), "utf8")).toContain("sample-network");

    await writeFile(path.join(root, "local/docker-compose.yaml"), "custom");
    await exec.applyTemplate({
      basePath: "local",
      template: "localDev/docker-compose.yaml.template",
      dict: { repoName: "changed" },
      overwrite: false,
    });
    expect(await readFile(path.join(root, "local/docker-compose.yaml"), "utf8")).toBe("custom");
  });

  test("hands every scaffolded TypeScript file to the formatter, and nothing else", async () => {
    // A template cannot sort imports that depend on the model name, and unsorted imports fail the format check.
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);
    const formatted: string[] = [];
    exec.getFormatter = () =>
      ({
        fixFiles: async (filePaths: string[]) => {
          formatted.push(...filePaths);
          return { fixed: [] };
        },
      }) as unknown as ReturnType<Executor["getFormatter"]>;

    await exec.applyTemplate({
      basePath: "apps/demo/page/task",
      template: "crudSinglePage",
      dict: { model: "task", appName: "demo" },
    });

    expect(formatted).toEqual([path.join(root, "apps/demo/page/task/_index.tsx")]);
  });

  test("an app hands its scaffolded files to the formatter too", async () => {
    const { root, app } = trackRoot(await createTempApp("demo"));
    const formatted: string[] = [];
    app.getFormatter = () =>
      ({
        fixFiles: async (filePaths: string[]) => {
          formatted.push(...filePaths);
          return { fixed: [] };
        },
      }) as unknown as ReturnType<Executor["getFormatter"]>;

    await app.applyTemplate({
      basePath: "page/task",
      template: "crudSinglePage",
      dict: { model: "task", appName: "demo" },
    });

    expect(formatted).toEqual([path.join(root, "apps/demo/page/task/_index.tsx")]);
  });

  test("hands the formatter only the files a template wrote, never one overwrite: false kept", async () => {
    const { root, app } = trackRoot(await createTempApp("demo"));
    const formatted: string[] = [];
    app.getFormatter = () =>
      ({
        fixFiles: async (filePaths: string[]) => {
          formatted.push(...filePaths);
          return { fixed: [] };
        },
      }) as unknown as ReturnType<Executor["getFormatter"]>;
    const scalarDir = path.join(root, "apps/demo/lib/__scalar/money");
    const own = "export class Money   {}\n";
    await writeText(path.join(scalarDir, "money.constant.ts"), own);

    const applied = await app.applyTemplate({
      basePath: "./lib/__scalar",
      template: "__scalar",
      dict: { model: "money", models: "moneys", sysName: "demo" },
      overwrite: false,
    });

    expect(applied.map((fileContent) => fileContent.filePath)).toContain(path.join(scalarDir, "money.constant.ts"));
    expect(formatted.sort((a, b) => a.localeCompare(b))).toEqual([
      path.join(scalarDir, "money.dictionary.ts"),
      path.join(scalarDir, "money.document.ts"),
    ]);
    expect(await readFile(path.join(scalarDir, "money.constant.ts"), "utf8")).toBe(own);
  });

  test("a scaffold rescans, so the scan after it sees the module it wrote", async () => {
    const { app } = trackRoot(await createTempApp("demo"));
    app.getFormatter = () =>
      ({ fixFiles: async () => ({ fixed: [] }) }) as unknown as ReturnType<Executor["getFormatter"]>;
    expect((await app.scan({ write: false })).getScalarModules()).toEqual([]);

    await app.applyTemplate({
      basePath: "./lib/__scalar",
      template: "__scalar",
      dict: { model: "money", models: "moneys", sysName: "demo" },
    });

    expect((await app.scan()).getScalarModules()).toEqual(["money"]);
  });

  test("a formatter that cannot run does not fail the scaffold", async () => {
    // create-akan-workspace scaffolds before `bun install`, when classes cannot be sorted; a lint fix beats a failed scaffold.
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);
    exec.getFormatter = () => {
      throw new Error("No bunfig.toml with a [fmt] table found");
    };

    const created = await exec.applyTemplate({
      basePath: "apps/demo/page/task",
      template: "crudSinglePage",
      dict: { model: "task", appName: "demo" },
    });

    expect(created).toHaveLength(1);
    expect(await readFile(path.join(root, "apps/demo/page/task/_index.tsx"), "utf8")).toContain("Task.Zone.Card");
  });

  test("applies hidden files and directories from CLI templates", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    await exec.applyTemplate({
      basePath: "workspace",
      template: "workspaceRoot",
      dict: { repoName: "sample", appName: "demo", serveDomain: "localhost" },
    });

    expect(await readFile(path.join(root, "workspace/.gitignore"), "utf8")).toContain("node_modules");
    expect(await readFile(path.join(root, "workspace/.env"), "utf8")).toContain("AKAN_PUBLIC_REPO_NAME");
    expect(await readFile(path.join(root, "workspace/.vscode/settings.json"), "utf8")).toContain("typescript.tsdk");
    expect(await readFile(path.join(root, "workspace/.cursor/rules/akan.mdc"), "utf8")).toContain(
      "Akan workspace agent guide",
    );
    expect(await readFile(path.join(root, "workspace/AGENTS.md"), "utf8")).toContain("sample Agent Guide");
    expect(await readFile(path.join(root, "workspace/bunfig.toml"), "utf8")).toBe(FmtConfig.block());
    expect(existsSync(path.join(root, "workspace/biome.json"))).toBe(false);
  });

  test("applies app sample signal test helpers", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    await exec.applyTemplate({
      basePath: "app",
      template: "appSample",
      dict: { appName: "demo" },
      options: { libs: [] },
    });

    await expect(readFile(path.join(root, "app/lib/task/task.service.test.ts"), "utf8")).rejects.toThrow();
    expect(await readFile(path.join(root, "app/lib/task/task.signal.spec.ts"), "utf8")).toContain("getCompletedTask");
    expect(await readFile(path.join(root, "app/lib/task/task.signal.test.ts"), "utf8")).toContain("Task signal smoke");
    expect(await readFile(path.join(root, "app/lib/task/task.document.ts"), "utf8")).toContain('action: "started"');
  });

  test("copies static files from CLI templates", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);

    await exec.applyTemplate({ basePath: "app", template: "app", dict: { appName: "demo" }, options: { libs: [] } });
    const templateRoot = path.resolve(import.meta.dir, "../templates/app/public");
    await expect(readFile(path.join(root, "app/public/apple-touch-icon.png"))).resolves.toEqual(
      await readFile(path.join(templateRoot, "apple-touch-icon.png")),
    );
    await expect(readFile(path.join(root, "app/public/favicon.ico"))).resolves.toEqual(
      await readFile(path.join(templateRoot, "favicon.ico")),
    );
  });

  test("keeps a static file already there when overwrite is false, and reports it unwritten", async () => {
    const root = await makeTempRoot();
    const exec = new Executor("fixture", root);
    await writeText(path.join(root, "app/public/favicon.ico"), "the app's own icon");

    const applied = await exec.applyTemplate({
      basePath: "app/public",
      template: "app/public/favicon.ico",
      overwrite: false,
    });

    expect(await readFile(path.join(root, "app/public/favicon.ico"), "utf8")).toBe("the app's own icon");
    expect(applied).toEqual([
      expect.objectContaining({ filePath: path.join(root, "app/public/favicon.ico"), written: false }),
    ]);
  });
});

describe("Workspace and app executor environment contracts", () => {
  const baseDevEnvKeys = [
    "AKAN_PUBLIC_APP_NAME",
    "AKAN_WORKSPACE_ROOT",
    "AKAN_WORKSPACE_ID",
    "AKAN_PUBLIC_REPO_NAME",
    "AKAN_PUBLIC_SERVE_DOMAIN",
    "AKAN_PUBLIC_ENV",
    "PORT_OFFSET",
  ];

  test("reads base development environment", () => {
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.AKAN_PUBLIC_APP_NAME = "demo";
    process.env.AKAN_WORKSPACE_ROOT = "/workspace";
    process.env.PORT_OFFSET = "10";

    expect(DevEnv.read()).toEqual({
      appName: "demo",
      workspaceRoot: "/workspace",
      repoName: "repo",
      serveDomain: "example.com",
      env: "local",
      portOffset: 10,
      workspaceId: undefined,
      defaulted: [],
    });
  });

  test("unset, the repo name is the origin remote's and the serve domain localhost, both marked defaulted", async () => {
    const root = await makeTempRoot();
    for (const args of [
      ["init", "-q"],
      ["remote", "add", "origin", "git@github.com:akan-team/fixture-repo.git"],
    ])
      expect(Bun.spawnSync(["git", ...args], { cwd: root }).exitCode).toBe(0);
    for (const key of ["AKAN_PUBLIC_REPO_NAME", "AKAN_PUBLIC_SERVE_DOMAIN", "AKAN_PUBLIC_ENV", "AKAN_WORKSPACE_ROOT"])
      delete process.env[key];

    expect(DevEnv.read(path.join(root, ".env"))).toMatchObject({
      repoName: "fixture-repo",
      serveDomain: "localhost",
      env: "debug",
      defaulted: ["AKAN_PUBLIC_REPO_NAME", "AKAN_PUBLIC_SERVE_DOMAIN"],
    });

    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    expect(DevEnv.read(path.join(root, ".env"))).toMatchObject({
      repoName: "fixture-repo",
      serveDomain: "example.com",
      defaulted: ["AKAN_PUBLIC_REPO_NAME"],
    });
  });

  test("a workspace with no .env, as a fresh clone has, runs local unless the shell names an environment", async () => {
    const root = await makeTempRoot();
    delete process.env.AKAN_PUBLIC_ENV;

    DevEnv.defaultCloneToLocal(root);
    expect(DevEnv.read(path.join(root, ".env")).env).toBe("local");

    process.env.AKAN_PUBLIC_ENV = "main";
    DevEnv.defaultCloneToLocal(root);
    expect(process.env.AKAN_PUBLIC_ENV).toBe("main");

    delete process.env.AKAN_PUBLIC_ENV;
    await writeFile(path.join(root, ".env"), "AKAN_PUBLIC_REPO_NAME=repo\n");
    DevEnv.defaultCloneToLocal(root);
    expect(DevEnv.read(path.join(root, ".env")).env).toBe("debug");
  });

  test("a build or tunnel for a real environment refuses a defaulted value, and a local one takes it", () => {
    const baseDevEnv = {
      repoName: "fixture-repo",
      serveDomain: "localhost",
      env: "debug" as const,
      portOffset: 0,
      workspaceRoot: undefined,
    };
    const defaulted = { ...baseDevEnv, defaulted: ["AKAN_PUBLIC_SERVE_DOMAIN" as const] };

    expect(() => DevEnv.assertDeployable(defaulted, "main", "akan build")).toThrow(
      'akan build for the "main" environment needs AKAN_PUBLIC_SERVE_DOMAIN (would be "localhost") set',
    );
    expect(() => DevEnv.assertDeployable(defaulted, "local", "akan build")).not.toThrow();
    expect(() => DevEnv.assertDeployable({ ...baseDevEnv, defaulted: [] }, "main", "akan build")).not.toThrow();
    expect(() => DevEnv.assertDeployable(baseDevEnv, "main", "akan build")).not.toThrow();
  });

  test("reads base development environment from an explicit env file", async () => {
    const root = await makeTempRoot();
    await writeFile(
      path.join(root, ".env"),
      [
        "AKAN_PUBLIC_REPO_NAME=file-repo",
        'AKAN_PUBLIC_SERVE_DOMAIN="file.example.com"',
        "AKAN_PUBLIC_ENV=develop",
        "AKAN_WORKSPACE_ROOT=/from-file",
        "AKAN_PUBLIC_APP_NAME=file-app",
        "PORT_OFFSET=7",
        "",
      ].join("\n"),
    );
    for (const key of baseDevEnvKeys) delete process.env[key];

    expect(DevEnv.read(path.join(root, ".env"))).toEqual({
      appName: "file-app",
      workspaceRoot: "/from-file",
      repoName: "file-repo",
      serveDomain: "file.example.com",
      env: "develop",
      portOffset: 7,
      workspaceId: undefined,
      defaulted: [],
    });
  });

  test("reads an explicit env file as Bun's own loader does, leaving inline comments out of the values", async () => {
    const root = await makeTempRoot();
    await writeFile(
      path.join(root, ".env"),
      [
        "# the workspace env",
        "AKAN_PUBLIC_SERVE_DOMAIN=example.com # prod domain",
        'AKAN_PUBLIC_REPO_NAME="file repo" # note',
        "AKAN_PUBLIC_ENV=develop#no space needed",
        "export AKAN_WORKSPACE_ID='ws # kept' # dropped",
        'AKAN_PUBLIC_APP_NAME="say \\"hi\\"\\nagain" # c',
        'AKAN_WORKSPACE_ROOT="/unterminated # c',
        "PORT_OFFSET=7",
        "",
      ].join("\r\n"),
    );
    for (const key of baseDevEnvKeys) delete process.env[key];

    expect(DevEnv.read(path.join(root, ".env"))).toEqual({
      appName: 'say \\"hi\\"\nagain',
      workspaceRoot: '"/unterminated',
      repoName: "file repo",
      serveDomain: "example.com",
      env: "develop",
      portOffset: 7,
      workspaceId: "ws # kept",
      defaulted: [],
    });
  });

  test("the shell outranks the workspace .env key by key, and a default stands in for what neither sets", async () => {
    const root = await makeTempRoot();
    await writeFile(
      path.join(root, ".env"),
      [
        "AKAN_PUBLIC_ENV=local",
        "AKAN_PUBLIC_REPO_NAME=file-repo",
        "AKAN_PUBLIC_SERVE_DOMAIN=file.example.com",
        "",
      ].join("\n"),
    );
    for (const key of baseDevEnvKeys) delete process.env[key];
    Object.assign(process.env, { AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_SERVE_DOMAIN: "shell.example.com" });

    expect(DevEnv.read(path.join(root, ".env"))).toMatchObject({
      env: "main",
      repoName: "file-repo",
      serveDomain: "shell.example.com",
      defaulted: [],
    });

    delete process.env.AKAN_PUBLIC_ENV;
    await writeFile(path.join(root, ".env"), "AKAN_PUBLIC_ENV=local\n");
    expect(DevEnv.read(path.join(root, ".env"))).toMatchObject({
      env: "local",
      serveDomain: "shell.example.com",
      defaulted: ["AKAN_PUBLIC_REPO_NAME"],
    });
  });

  test("an empty export reads as unset, so the .env's value stands", async () => {
    const root = await makeTempRoot();
    await writeFile(
      path.join(root, ".env"),
      "AKAN_PUBLIC_ENV=main\nAKAN_PUBLIC_REPO_NAME=file-repo\nAKAN_PUBLIC_SERVE_DOMAIN=file.example.com\n",
    );
    for (const key of baseDevEnvKeys) delete process.env[key];
    Object.assign(process.env, { AKAN_PUBLIC_ENV: "", AKAN_PUBLIC_REPO_NAME: "", AKAN_PUBLIC_SERVE_DOMAIN: "" });

    expect(DevEnv.read(path.join(root, ".env"))).toMatchObject({
      env: "main",
      repoName: "file-repo",
      serveDomain: "file.example.com",
      defaulted: [],
    });
  });

  test("builds app command environment and prepareCommand artifacts", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.PORT_OFFSET = "3";

    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/demo/private"), { recursive: true });
    await mkdir(path.join(root, "apps/demo/public"), { recursive: true });
    await writeFile(
      path.join(root, "apps/demo/akan.config.ts"),
      [
        "export default {",
        '  routes: [{ basePath: "admin", domains: { debug: ["Admin.Debug.Example.com:8282"] } }],',
        '  i18n: { locales: ["en", "ko"], defaultLocale: "ko" },',
        "};",
        "",
      ].join("\n"),
    );

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const app = AppExecutor.from(workspace, "demo");
    const env = app.getCommandEnv({ EXTRA: "ok" });
    expect(env.AKAN_PUBLIC_APP_NAME).toBe("demo");
    expect(env.AKAN_WORKSPACE_ROOT).toBe(root);
    expect(env.PORT).toBe("8285");
    expect(env.AKAN_PUBLIC_CLIENT_PORT).toBe("8285");
    expect(env.AKAN_PUBLIC_SERVER_PORT).toBe("8285");
    expect(env.EXTRA).toBe("ok");

    const shellOperationMode = process.env.AKAN_PUBLIC_OPERATION_MODE;
    const shellServerPort = process.env.AKAN_PUBLIC_SERVER_PORT;
    process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
    process.env.AKAN_PUBLIC_SERVER_PORT = "8282";
    const prepared = await app.prepareCommand("build");
    const bakedOperationMode = process.env.AKAN_PUBLIC_OPERATION_MODE;
    const bakedServerPort = process.env.AKAN_PUBLIC_SERVER_PORT;
    if (shellOperationMode === undefined) delete process.env.AKAN_PUBLIC_OPERATION_MODE;
    else process.env.AKAN_PUBLIC_OPERATION_MODE = shellOperationMode;
    if (shellServerPort !== undefined) process.env.AKAN_PUBLIC_SERVER_PORT = shellServerPort;
    expect(bakedServerPort).toBeUndefined();
    expect(bakedOperationMode).toBeUndefined();
    expect(prepared.env.AKAN_COMMAND_TYPE).toBe("build");
    expect(prepared.env.AKAN_PUBLIC_BASE_PATHS).toBe("admin");
    expect(prepared.env.AKAN_DATABASE_MODE).toBe("single");
    expect(prepared.env.AKAN_DATABASE_MODES).toBe("single");
    // Bundling bakes each AKAN_PUBLIC_* into a literal, so a dev port published here would outrank the container PORT.
    expect(process.env.AKAN_PUBLIC_APP_NAME).toBe("demo");
    expect(process.env.AKAN_PUBLIC_CLIENT_PORT).toBeUndefined();
    expect(process.env.AKAN_PUBLIC_SERVER_PORT).toBeUndefined();
    expect((await stat(path.join(root, "dist/apps/demo/private"))).isDirectory()).toBe(true);
    expect((await stat(path.join(root, "dist/apps/demo/public"))).isDirectory()).toBe(true);
  });

  test("the app command env hands the dev server the local defaults that stood in for unset values", async () => {
    const root = await makeTempRoot();
    delete process.env.AKAN_PUBLIC_REPO_NAME;
    delete process.env.AKAN_PUBLIC_SERVE_DOMAIN;
    process.env.AKAN_WORKSPACE_ROOT = root;
    const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), "defaults");

    const env = app.getCommandEnv();
    expect(env.AKAN_PUBLIC_SERVE_DOMAIN).toBe("localhost");
    expect(env.AKAN_PUBLIC_REPO_NAME).toBe(DevEnv.read().repoName);

    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    expect(app.getCommandEnv().AKAN_PUBLIC_SERVE_DOMAIN).toBe("example.com");
  });

  test("loading akan.config.ts leaves process.env alone, and publishing a command's env writes it", async () => {
    const root = await makeTempRoot();
    const saved = { ...process.env };
    Object.assign(process.env, {
      AKAN_PUBLIC_REPO_NAME: "repo",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "local",
      AKAN_PUBLIC_LOCALES: "shell",
      PORT_OFFSET: "0",
    });
    delete process.env.AKAN_PUBLIC_API_PREFIX;
    delete process.env.AKAN_PUBLIC_APP_NAME;
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/envdemo/page"), { recursive: true });
    await writeFile(
      path.join(root, "apps/envdemo/akan.config.ts"),
      'export default { i18n: { locales: ["en", "ko"], defaultLocale: "ko" }, api: { prefix: "/rpc" } };\n',
    );
    try {
      const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), "envdemo");
      await app.getConfig();
      expect(process.env.AKAN_PUBLIC_LOCALES).toBe("shell");
      expect(process.env.AKAN_PUBLIC_API_PREFIX).toBeUndefined();
      expect(app.getCommandEnv()).toMatchObject({ AKAN_PUBLIC_LOCALES: "en,ko", AKAN_PUBLIC_API_PREFIX: "/rpc" });

      const { env, publicEnv } = await app.publishCommandEnv("start");
      expect(publicEnv).toMatchObject({
        AKAN_PUBLIC_APP_NAME: "envdemo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_LOCALES: "en,ko",
        AKAN_PUBLIC_DEFAULT_LOCALE: "ko",
        AKAN_PUBLIC_API_PREFIX: "/rpc",
        AKAN_PUBLIC_BASE_PATHS: "",
      });
      expect(Object.isFrozen(publicEnv)).toBe(true);
      expect(app.getPublicEnv()).toBe(publicEnv);
      expect(env).toMatchObject({ ...publicEnv, NODE_ENV: "development", AKAN_COMMAND_TYPE: "start" });
      expect(process.env).toMatchObject({ AKAN_PUBLIC_LOCALES: "en,ko", AKAN_PUBLIC_API_PREFIX: "/rpc" });
      expect(process.env.AKAN_PUBLIC_APP_NAME).toBeUndefined();

      const built = await app.publishCommandEnv("build", { image: { AKAN_PUBLIC_ENV: "main" } });
      expect(built.publicEnv).toMatchObject({ AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_APP_NAME: "envdemo" });
      expect(built.publicEnv).not.toHaveProperty("AKAN_PUBLIC_CLIENT_PORT");
      expect(process.env).toMatchObject({ AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_APP_NAME: "envdemo" });
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });

  test("akan start clears the dev output and keeps the caches, what a build or a typecheck beside it uses, and a native folder from before dist/native", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.PORT_OFFSET = "0";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/startclean/page"), { recursive: true });
    await writeFile(path.join(root, "apps/startclean/akan.config.ts"), "export default {};\n");
    const akan = path.join(root, "apps/startclean/.akan");
    const kept = [
      "native/desktop/updates/macos-arm64/main.json",
      "native/desktop/build/macos/App.app",
      "cache/bin/ffmpeg",
      "cache/cssCandidates.json",
      "cache/fontCache.json",
      "cache/fonts/Assistant-400-normal-abc.woff2",
      path.relative(".akan", RouteRuntimeReport.file),
      "generated/overrides/_overrides_tsx.tsx",
      "typecheck/tsconfig.tests.tsbuildinfo",
    ];
    const removed = [
      "artifact/client/app.js",
      "artifact/fontCache.json",
      "desktop/server/main.js",
      "mobile/desktop/native/macos/App.app",
    ];
    for (const file of [...kept, ...removed]) await writeText(path.join(akan, file), "x");

    const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), "startclean");
    await app.prepareCommand("start");

    for (const file of kept) expect(existsSync(path.join(akan, file))).toBe(true);
    for (const file of [...removed, "artifact", "desktop", "mobile"])
      expect(existsSync(path.join(akan, file))).toBe(false);
  });

  //? One app is named as a folder its build writes, a name `getPath` folds into the build folder itself.
  test.each(["buildkept", "csr"])("a build of %s empties its folder but for the data a server wrote", async (name) => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.PORT_OFFSET = "0";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, `apps/${name}/page`), { recursive: true });
    await writeFile(path.join(root, `apps/${name}/akan.config.ts`), "export default {};\n");
    const dist = path.join(root, "dist/apps", name);
    const data = ["sqlite/shop-main.db", "local/apps/shop/photo.png", "data/own.json"];
    const built = ["main.js", "csr/index.html", ".akan/artifact/a.js", "runtime/akan.sock"];
    const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), name);
    const said: string[] = [];
    app.logger.info = (message: string) => void said.push(message);

    for (const file of built) await writeText(path.join(dist, file), "x");
    await app.prepareCommand("build");
    expect(existsSync(path.join(dist, "main.js"))).toBe(false);
    expect(said).toEqual([]);

    for (const file of [...built, ...data]) await writeText(path.join(dist, file), "x");
    await app.prepareCommand("build");
    for (const file of data) expect(await Bun.file(path.join(dist, file)).text()).toBe("x");
    for (const file of built) expect(existsSync(path.join(dist, file))).toBe(false);
    expect(said).toEqual([expect.stringContaining(`dist/apps/${name} keeps sqlite, local, data`)]);
  });

  test("akan start keeps the client modules the last server built, and nothing a tab could load them through", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.PORT_OFFSET = "0";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/startkept/page"), { recursive: true });
    await writeFile(path.join(root, "apps/startkept/akan.config.ts"), "export default {};\n");
    const artifact = path.join(root, "apps/startkept/.akan/artifact");
    const kept = ["ssr-dev/graph.json", "ssr-dev/modules/a.js", "ssr-dev/modules/a.js.map"];
    const removed = [
      "base-artifact.json",
      "client/app.js",
      "csr-dev/graph.json",
      "ssr-dev/manifest.json",
      "ssr-dev/app.js",
      "ssr-dev/vendor-1.js",
      "ssr-dev/patch-2.js",
      "ssr-dev/.patching",
    ];
    for (const file of [...kept, ...removed]) await writeText(path.join(artifact, file), "x");

    const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), "startkept");
    await app.prepareCommand("start");

    for (const file of kept) expect(existsSync(path.join(artifact, file))).toBe(true);
    for (const file of removed) expect(existsSync(path.join(artifact, file))).toBe(false);
  });

  test("akan start removes a cache temp file a killed start left, and keeps one a running start is writing", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.PORT_OFFSET = "0";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/starttemps/page"), { recursive: true });
    await writeFile(path.join(root, "apps/starttemps/akan.config.ts"), "export default {};\n");
    const cache = path.join(root, "apps/starttemps/.akan/cache");
    const stale = ["cssCandidates.json.1.a.tmp", "fonts/x.woff2.1.b.tmp"];
    const fresh = ["fontCache.json.2.c.tmp", "fonts/x.woff2.2.d.tmp"];
    const kept = [...fresh, "cssCandidates.json", "fonts/x.woff2"];
    for (const file of [...stale, ...kept]) await writeText(path.join(cache, file), "x");
    const twoMinutesAgo = new Date(Date.now() - 120_000);
    for (const file of stale) await utimes(path.join(cache, file), twoMinutesAgo, twoMinutesAgo);

    const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), "starttemps");
    await app.prepareCommand("start");

    for (const file of stale) expect(existsSync(path.join(cache, file))).toBe(false);
    for (const file of kept) expect(existsSync(path.join(cache, file))).toBe(true);
  });

  describe("syncPages", () => {
    // `AppExecutor.from` memoises by name, so each test needs a name no other test has used.
    const makeAppWithLibPages = async (
      appName: string,
      { config = "export default {};\n", libs = { shared: ["about"] } as Record<string, string[] | null> } = {},
    ) => {
      const root = await makeTempRoot();
      process.env.AKAN_PUBLIC_REPO_NAME = "repo";
      process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
      process.env.AKAN_PUBLIC_ENV = "local";
      process.env.PORT_OFFSET = "0";
      await writeJson(path.join(root, "package.json"), rootPackageJson());
      for (const [lib, routes] of Object.entries(libs)) {
        await mkdir(path.join(root, "libs", lib), { recursive: true });
        for (const route of routes ?? []) {
          await mkdir(path.join(root, "libs", lib, "page", route), { recursive: true });
          await writeFile(path.join(root, "libs", lib, "page", route, "_index.tsx"), PAGE_SOURCE);
        }
      }
      await mkdir(path.join(root, "apps", appName, "page"), { recursive: true });
      await writeFile(path.join(root, "apps", appName, "akan.config.ts"), config);
      const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
      return { root, app: AppExecutor.from(workspace, appName), appRoot: path.join(root, "apps", appName) };
    };

    test("links every lib dep that ships a page folder when enabled with true", async () => {
      const { app, appRoot } = await makeAppWithLibPages("pages-true", {
        config: "export default { syncPageLibs: true };\n",
        libs: { shared: ["about"], util: null },
      });
      expect(await app.syncPages(["shared", "util"])).toBe(true);

      const link = path.join(appRoot, "page/(libs)/(shared)");
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(await lstat(path.join(appRoot, "page/(libs)/(util)")).catch(() => null)).toBeNull();
      expect(await app.getPageKeys({ refresh: true })).toEqual(["./(libs)/(shared)/about/_index.tsx"]);
    });

    test("is a no-op when the links already match the config", async () => {
      const { app } = await makeAppWithLibPages("pages-noop", {
        config: "export default { syncPageLibs: ['shared'] };\n",
      });
      expect(await app.syncPages(["shared"])).toBe(true);
      expect(await app.syncPages(["shared"])).toBe(false);
    });

    test("removes the synced page folder when disabled", async () => {
      const { app, appRoot } = await makeAppWithLibPages("pages-disable", {
        config: "export default { syncPageLibs: true };\n",
      });
      await app.syncPages(["shared"]);
      expect((await lstat(path.join(appRoot, "page/(libs)/(shared)"))).isSymbolicLink()).toBe(true);

      await writeFile(path.join(appRoot, "akan.config.ts"), "export default { syncPageLibs: false };\n");
      await app.getConfig({ refresh: true });
      expect(await app.syncPages(["shared"])).toBe(true);
      expect(await lstat(path.join(appRoot, "page/(libs)")).catch(() => null)).toBeNull();
    });

    test("clears a link whose lib page folder was deleted, and keeps the workspace walkable", async () => {
      const { root, app, appRoot } = await makeAppWithLibPages("pages-dangling", {
        config: "export default { syncPageLibs: true };\n",
      });
      await app.syncPages(["shared"]);
      await rm(path.join(root, "libs/shared/page"), { recursive: true, force: true });

      // A dangling link sits 3 levels under apps/, which is inside the workspace app scan's walk.
      expect(await app.workspace.getApps()).toEqual(["pages-dangling"]);
      expect(await app.syncPages(["shared"])).toBe(true);
      expect(await lstat(path.join(appRoot, "page/(libs)")).catch(() => null)).toBeNull();
    });

    test("rejects a lib the app does not depend on, and one without a page folder", async () => {
      const { app } = await makeAppWithLibPages("pages-unknown", {
        config: "export default { syncPageLibs: ['missing'] };\n",
      });
      await expect(app.syncPages(["shared"])).rejects.toThrow("does not depend on it");

      const { app: noPage } = await makeAppWithLibPages("pages-nopage", {
        config: "export default { syncPageLibs: ['util'] };\n",
        libs: { util: null },
      });
      await expect(noPage.syncPages(["util"])).rejects.toThrow("libs/util/page does not exist");
    });

    test("links into every basePath when the app declares subRoutes", async () => {
      const { app, appRoot } = await makeAppWithLibPages("pages-baseroutes", {
        config: [
          "export default {",
          "  syncPageLibs: true,",
          '  routes: [{ basePath: "admin", domains: {} }, { basePath: "shop", domains: {} }],',
          "};",
          "",
        ].join("\n"),
      });
      await app.syncPages(["shared"]);

      expect((await lstat(path.join(appRoot, "page/admin/(libs)/(shared)"))).isSymbolicLink()).toBe(true);
      expect((await lstat(path.join(appRoot, "page/shop/(libs)/(shared)"))).isSymbolicLink()).toBe(true);
      expect(await app.getPageKeys({ refresh: true })).toEqual([
        "./admin/(libs)/(shared)/about/_index.tsx",
        "./shop/(libs)/(shared)/about/_index.tsx",
      ]);
    });

    test("a route's own syncPageLibs decides which lib pages its basePath mounts", async () => {
      const { app, appRoot } = await makeAppWithLibPages("pages-route-libs", {
        config: [
          "export default {",
          "  syncPageLibs: true,",
          "  routes: [",
          '    { basePath: "admin", domains: {} },',
          '    { basePath: "edge", domains: {}, syncPageLibs: false },',
          '    { basePath: "shop", domains: {}, syncPageLibs: ["social"] },',
          "  ],",
          "};",
          "",
        ].join("\n"),
        libs: { shared: ["about"], social: ["feed"] },
      });
      expect(await app.syncPages(["shared", "social"])).toBe(true);

      expect(await app.getPageKeys({ refresh: true })).toEqual([
        "./admin/(libs)/(shared)/about/_index.tsx",
        "./admin/(libs)/(social)/feed/_index.tsx",
        "./shop/(libs)/(social)/feed/_index.tsx",
      ]);
      expect(await lstat(path.join(appRoot, "page/edge/(libs)")).catch(() => null)).toBeNull();
      expect(await app.syncPages(["shared", "social"])).toBe(false);
    });

    test("refuses a route that sets syncPageLibs without a basePath", async () => {
      const { app } = await makeAppWithLibPages("pages-route-libs-root", {
        config: "export default { routes: [{ domains: {}, syncPageLibs: false }] };\n",
      });
      await expect(app.syncPages(["shared"])).rejects.toThrow("sets syncPageLibs without a basePath");
    });

    test("refuses two routes of one basePath that set different syncPageLibs", async () => {
      const { app } = await makeAppWithLibPages("pages-route-libs-twice", {
        config: [
          "export default {",
          "  routes: [",
          '    { basePath: "shop", domains: {}, syncPageLibs: ["shared"] },',
          '    { basePath: "shop", domains: {}, syncPageLibs: false },',
          "  ],",
          "};",
          "",
        ].join("\n"),
      });
      await expect(app.syncPages(["shared"])).rejects.toThrow('share basePath "shop" and set different syncPageLibs');
    });

    test("names the route whose syncPageLibs lists an unknown lib, and checks the app's list no route uses", async () => {
      const { app } = await makeAppWithLibPages("pages-route-libs-unknown", {
        config: 'export default { routes: [{ basePath: "shop", domains: {}, syncPageLibs: ["missing"] }] };\n',
      });
      await expect(app.syncPages(["shared"])).rejects.toThrow(
        `app "pages-route-libs-unknown"'s route "shop" lists lib "missing"`,
      );

      const { app: unused } = await makeAppWithLibPages("pages-route-libs-unused", {
        config: [
          "export default {",
          '  syncPageLibs: ["missing"],',
          '  routes: [{ basePath: "shop", domains: {}, syncPageLibs: false }],',
          "};",
          "",
        ].join("\n"),
      });
      await expect(unused.syncPages(["shared"])).rejects.toThrow(
        'app "pages-route-libs-unused" lists lib "missing" but the app does not depend on it',
      );
    });

    test("rejects a lib route that collides with an app route", async () => {
      const { app, appRoot } = await makeAppWithLibPages("pages-collide", {
        config: "export default { syncPageLibs: true };\n",
      });
      await mkdir(path.join(appRoot, "page/(marketing)/about"), { recursive: true });
      await writeFile(path.join(appRoot, "page/(marketing)/about/_index.tsx"), PAGE_SOURCE);
      await app.syncPages(["shared"]);

      await expect(app.getPageKeys({ refresh: true })).rejects.toThrow('duplicate page route "/:lang/about"');
    });

    test("rejects two libs that mount the same route", async () => {
      const { app } = await makeAppWithLibPages("pages-collide-libs", {
        config: "export default { syncPageLibs: true };\n",
        libs: { shared: ["about"], social: ["about"] },
      });
      await app.syncPages(["shared", "social"]);

      await expect(app.getPageKeys({ refresh: true })).rejects.toThrow('duplicate page route "/:lang/about"');
    });
  });

  describe("syncAssets", () => {
    const makeAppWithLibAssets = async (appName: string) => {
      const root = await makeTempRoot();
      process.env.AKAN_PUBLIC_REPO_NAME = "repo";
      process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
      process.env.AKAN_PUBLIC_ENV = "local";
      process.env.PORT_OFFSET = "0";
      await writeJson(path.join(root, "package.json"), rootPackageJson());
      await mkdir(path.join(root, "libs/shared/public"), { recursive: true });
      await writeFile(path.join(root, "libs/shared/public/logo.png"), "logo");
      await mkdir(path.join(root, "libs/shared/private"), { recursive: true });
      await writeFile(path.join(root, "libs/shared/private/rules.json"), "{}");
      await mkdir(path.join(root, "apps", appName), { recursive: true });
      await writeFile(path.join(root, "apps", appName, "akan.config.ts"), "export default {};\n");
      const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
      return { root, app: AppExecutor.from(workspace, appName), appRoot: path.join(root, "apps", appName) };
    };

    test("links lib assets into the app instead of copying them", async () => {
      const { app, appRoot } = await makeAppWithLibAssets("assets-link");
      await app.syncAssets(["shared"]);

      const publicLink = path.join(appRoot, "public/libs/shared");
      const privateLink = path.join(appRoot, "private/libs/shared");
      expect((await lstat(publicLink)).isSymbolicLink()).toBe(true);
      expect((await lstat(privateLink)).isSymbolicLink()).toBe(true);
      expect(await readFile(path.join(publicLink, "logo.png"), "utf8")).toBe("logo");
      expect(await readFile(path.join(privateLink, "rules.json"), "utf8")).toBe("{}");
      if (process.platform !== "win32") expect(path.isAbsolute(await readlink(publicLink))).toBe(false);
    });

    test("drops links for deps that no longer ship assets", async () => {
      const { app, appRoot } = await makeAppWithLibAssets("assets-drop");
      await app.syncAssets(["shared"]);
      await app.syncAssets([]);

      expect(await lstat(path.join(appRoot, "public/libs")).catch(() => null)).toBeNull();
      expect(await lstat(path.join(appRoot, "private/libs")).catch(() => null)).toBeNull();
    });

    test("removes a link whose target disappeared", async () => {
      const { root, app, appRoot } = await makeAppWithLibAssets("assets-dangling");
      await app.syncAssets(["shared"]);
      await rm(path.join(root, "libs/shared/public"), { recursive: true, force: true });

      const publicLink = path.join(appRoot, "public/libs/shared");
      await app.removeDir(publicLink);
      expect(await lstat(publicLink).catch(() => null)).toBeNull();
    });

    test("removing a linked dir with a trailing separator keeps the lib source", async () => {
      const { root, app, appRoot } = await makeAppWithLibAssets("assets-trailing");
      await app.syncAssets(["shared"]);

      const publicLink = path.join(appRoot, "public/libs/shared");
      await app.removeDir(`${publicLink}${path.sep}`);
      expect(await lstat(publicLink).catch(() => null)).toBeNull();
      expect(await readFile(path.join(root, "libs/shared/public/logo.png"), "utf8")).toBe("logo");
    });

    test("materializes linked lib assets into dist on build", async () => {
      const { root, app } = await makeAppWithLibAssets("assets-dist");
      await app.syncAssets(["shared"]);
      await app.prepareCommand("build");

      const distPublicLib = path.join(root, "dist/apps/assets-dist/public/libs/shared");
      expect((await lstat(distPublicLib)).isSymbolicLink()).toBe(false);
      expect(await readFile(path.join(distPublicLib, "logo.png"), "utf8")).toBe("logo");
      expect(await readFile(path.join(root, "dist/apps/assets-dist/private/libs/shared/rules.json"), "utf8")).toBe(
        "{}",
      );
    });
  });

  describe("devOnly routes", () => {
    const makeAppWithRoutes = async (appName: string, routes: Record<string, string>) => {
      const root = await makeTempRoot();
      process.env.AKAN_PUBLIC_REPO_NAME = "repo";
      process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
      process.env.AKAN_PUBLIC_ENV = "local";
      process.env.PORT_OFFSET = "0";
      await writeJson(path.join(root, "package.json"), rootPackageJson());
      await mkdir(path.join(root, "apps", appName, "page"), { recursive: true });
      await writeFile(path.join(root, "apps", appName, "akan.config.ts"), "export default {};\n");
      for (const [rel, source] of Object.entries(routes)) {
        const filePath = path.join(root, "apps", appName, "page", rel);
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, source);
      }
      const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
      return { root, app: AppExecutor.from(workspace, appName) };
    };
    const configuredPage = (config: string) =>
      `import { page } from "akanjs/client";\nexport default page().config(${config}).render(() => null);\n`;
    const devOnlyPage = configuredPage("{ devOnly: true }");
    const devOnlyLayout =
      'import { layout } from "akanjs/client";\nexport default layout().config({ devOnly: true }).render(({ children }) => children);\n';

    test("keeps dev-only routes outside of a build", async () => {
      const { app } = await makeAppWithRoutes("devonly-start", {
        "_index.tsx": PAGE_SOURCE,
        "debug/_index.tsx": devOnlyPage,
      });

      expect(await app.getPageKeys({ refresh: true })).toEqual(["./_index.tsx", "./debug/_index.tsx"]);
    });

    test("drops a dev-only page from the build", async () => {
      const { app } = await makeAppWithRoutes("devonly-page", {
        "_index.tsx": PAGE_SOURCE,
        "debug/_index.tsx": devOnlyPage,
      });
      await app.prepareCommand("build");

      expect(await app.getPageKeys()).toEqual(["./_index.tsx"]);
    });

    test("drops a dev-only layout together with every route under it", async () => {
      const { app } = await makeAppWithRoutes("devonly-layout", {
        "_index.tsx": PAGE_SOURCE,
        "(dev)/_layout.tsx": devOnlyLayout,
        "(dev)/debug/_index.tsx": PAGE_SOURCE,
        "(dev)/debug/deep/_index.tsx": PAGE_SOURCE,
        "keep/_index.tsx": PAGE_SOURCE,
      });
      await app.prepareCommand("build");

      expect(await app.getPageKeys()).toEqual(["./_index.tsx", "./keep/_index.tsx"]);
    });

    test("treats devOnly: false as a normal route", async () => {
      const { app } = await makeAppWithRoutes("devonly-false", {
        "_index.tsx": configuredPage("{ devOnly: false, cache: true }"),
      });
      await app.prepareCommand("build");

      expect(await app.getPageKeys()).toEqual(["./_index.tsx"]);
    });

    test("rejects a devOnly value the build cannot read statically", async () => {
      const { app } = await makeAppWithRoutes("devonly-dynamic", {
        "_index.tsx": configuredPage('{ devOnly: process.env.NODE_ENV !== "production" }'),
      });

      await expect(app.getPageKeys({ refresh: true })).rejects.toThrow("devOnly must be a literal true or false");
    });

    test("reads devOnly through a satisfies annotation", async () => {
      const { app } = await makeAppWithRoutes("devonly-satisfies", {
        "_index.tsx": PAGE_SOURCE,
        "debug/_index.tsx": configuredPage("{ devOnly: true } satisfies { devOnly: boolean }"),
      });
      await app.prepareCommand("build");

      expect(await app.getPageKeys()).toEqual(["./_index.tsx"]);
    });
  });

  describe("getDevPort", () => {
    const makeWorkspaceWithApps = async (names: string[]) => {
      const root = await makeTempRoot();
      process.env.AKAN_PUBLIC_REPO_NAME = "repo";
      process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
      process.env.AKAN_PUBLIC_ENV = "local";
      process.env.PORT_OFFSET = "0";
      delete process.env.PORT;
      await writeJson(path.join(root, "package.json"), rootPackageJson());
      for (const name of names) {
        await mkdir(path.join(root, "apps", name), { recursive: true });
        await writeFile(path.join(root, "apps", name, "akan.config.ts"), "export default {};\n");
      }
      return new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    };

    test("derives the port from the app's position in the sorted apps listing", async () => {
      const workspace = await makeWorkspaceWithApps(["port-a", "port-b"]);

      expect(await AppExecutor.from(workspace, "port-a").getDevPort()).toBe(8282);
      expect(await AppExecutor.from(workspace, "port-b").getDevPort()).toBe(8283);
    });

    test("moves when another app appears before it, which is why pinning exists", async () => {
      const workspace = await makeWorkspaceWithApps(["drift-b"]);
      const app = AppExecutor.from(workspace, "drift-b");
      expect(await app.getDevPort()).toBe(8282);

      // Sorts ahead of `drift-b`, so the same app gets another port — and a dev host recomputes it on each restart.
      await mkdir(path.join(workspace.workspaceRoot, "apps/drift-a"), { recursive: true });
      await writeFile(path.join(workspace.workspaceRoot, "apps/drift-a/akan.config.ts"), "export default {};\n");

      expect(await app.getDevPort()).toBe(8283);
    });

    test("AKAN_DEV_PORT pins it, and survives an app appearing before it", async () => {
      const workspace = await makeWorkspaceWithApps(["pin-b"]);
      const app = AppExecutor.from(workspace, "pin-b");
      process.env.AKAN_DEV_PORT = "12345";

      expect(await app.getDevPort()).toBe(12345);

      await mkdir(path.join(workspace.workspaceRoot, "apps/pin-a"), { recursive: true });
      await writeFile(path.join(workspace.workspaceRoot, "apps/pin-a/akan.config.ts"), "export default {};\n");

      expect(await app.getDevPort()).toBe(12345);
    });

    test("PORT pins it as it does a built server, and AKAN_DEV_PORT outranks it", async () => {
      const workspace = await makeWorkspaceWithApps(["env-a", "env-b"]);
      const app = AppExecutor.from(workspace, "env-b");
      delete process.env.AKAN_DEV_PORT;
      process.env.PORT = "28284";
      try {
        expect(await app.getDevPort()).toBe(28284);
        expect((await app.prepareCommand("start")).env.PORT).toBe("28284");

        process.env.AKAN_DEV_PORT = "12345";
        expect(await app.getDevPort()).toBe(12345);

        process.env.AKAN_DEV_PORT = "";
        expect(await app.getDevPort()).toBe(28284);
      } finally {
        delete process.env.PORT;
        delete process.env.AKAN_DEV_PORT;
      }
    });

    test("an empty AKAN_DEV_PORT or a 0 sets none", async () => {
      const workspace = await makeWorkspaceWithApps(["bad-a"]);
      const app = AppExecutor.from(workspace, "bad-a");

      for (const value of ["", " ", "0"]) {
        process.env.AKAN_DEV_PORT = value;
        expect(await app.getDevPort()).toBe(8282);
      }
    });

    test.each(["AKAN_DEV_PORT", "PORT"])("refuses an impossible %s and says what to set", async (name) => {
      const workspace = await makeWorkspaceWithApps(["bad-a"]);
      const app = AppExecutor.from(workspace, "bad-a");
      delete process.env.AKAN_DEV_PORT;
      try {
        for (const value of ["-1", "nope", "70000", "8282.5"]) {
          process.env[name] = value;
          await expect(app.getDevPort()).rejects.toThrow(
            `${name}=${value} is no port bad-a can run on. Set it to a whole number from 1 to 65535, or leave it out.`,
          );
        }
      } finally {
        delete process.env[name];
      }
    });

    test("refuses a PORT_OFFSET that leaves the app no port", async () => {
      const workspace = await makeWorkspaceWithApps(["far-a", "far-b"]);
      delete process.env.AKAN_DEV_PORT;
      process.env.PORT_OFFSET = "57253";

      expect(await AppExecutor.from(workspace, "far-a").getDevPort()).toBe(65_535);
      await expect(AppExecutor.from(workspace, "far-b").getDevPort()).rejects.toThrow(
        "PORT_OFFSET=57253 leaves far-b no port from 1 to 65535",
      );
    });
  });

  describe("root layout source validation during page key discovery", () => {
    const makeRouteValidationApp = async (appName: string, config: string, files: Record<string, string>) => {
      const root = await makeTempRoot();
      process.env.AKAN_PUBLIC_REPO_NAME = "repo";
      process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
      process.env.AKAN_PUBLIC_ENV = "local";
      await writeJson(path.join(root, "package.json"), rootPackageJson());
      await mkdir(path.join(root, "apps", appName), { recursive: true });
      await writeFile(path.join(root, `apps/${appName}/akan.config.ts`), config);
      for (const [file, source] of Object.entries(files)) {
        const filePath = path.join(root, `apps/${appName}/page`, file);
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, source);
      }
      const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
      return AppExecutor.from(workspace, appName);
    };
    const rootWsConnectLayout = [
      'import { rootLayout } from "akanjs/client";',
      "export default rootLayout().wsConnect(false).render(({ children }) => children);",
      "",
    ].join("\n");
    const layoutSource =
      'import { layout } from "akanjs/client";\nexport default layout().render(({ children }) => children);\n';
    const wsConnectExportLayout = `export const wsConnect = false;\n${layoutSource}`;

    test("accepts wsConnect on a configured base-path root layout", async () => {
      process.env.AKAN_PUBLIC_BASE_PATHS = "web,admin";
      const app = await makeRouteValidationApp(
        "base-path-root-ws",
        [
          "export default {",
          '  routes: [{ basePath: "web", domains: {} }, { basePath: "admin", domains: {} }],',
          "};",
          "",
        ].join("\n"),
        { "admin/_layout.tsx": rootWsConnectLayout },
      );

      await expect(app.getPageKeys({ refresh: true })).resolves.toEqual(["./admin/_layout.tsx"]);
    });

    test("names every file that breaks the convention, by its path in the workspace", async () => {
      const app = await makeRouteValidationApp("many-old-pages", "export default {};\n", {
        "_index.tsx": 'import { page } from "akanjs/client";\n\nexport default page().render(() => null);\n',
        "about.tsx": "export default function Page() {\n  return null;\n}\n",
        "team/_layout.tsx": "export default function Layout() {\n  return null;\n}\n",
      });

      const error = await app.getPageKeys({ refresh: true }).catch((thrown: unknown) => thrown);
      const where = "[route-convention] apps/many-old-pages/page/";
      const recipe = 'see "Migrating page/" in `akan guideline show workspaceRecipes`';
      expect((error as Error).message.split("\n")).toEqual([
        `${where}about.tsx has no route chain as its default export; write \`export default page()…\` — ${recipe}`,
        `${where}team/_layout.tsx has no route chain as its default export; write \`export default layout()…\` — ${recipe}`,
      ]);
    });

    test("rejects wsConnect on a nested layout", async () => {
      const app = await makeRouteValidationApp(
        "nested-layout-ws",
        'export default { routes: [{ basePath: "admin", domains: {} }] };\n',
        { "admin/users/_layout.tsx": wsConnectExportLayout },
      );

      await expect(app.getPageKeys({ refresh: true })).rejects.toThrow(/unsupported export "wsConnect"/);
    });

    test("accepts wsConnect on a grouped root layout", async () => {
      const app = await makeRouteValidationApp("grouped-root-ws", "export default {};\n", {
        "(docs)/_layout.tsx": rootWsConnectLayout,
      });

      await expect(app.getPageKeys({ refresh: true })).resolves.toEqual(["./(docs)/_layout.tsx"]);
    });

    const levelBoundaryLayout = `export const LevelBoundary = ({ children }) => children;\n${layoutSource}`;

    test("refuses a LevelBoundary export on the app's root layout, which the generated one would ignore", async () => {
      const app = await makeRouteValidationApp("root-level-boundary", "export default {};\n", {
        "_layout.tsx": levelBoundaryLayout,
      });

      await expect(app.getPageKeys({ refresh: true })).rejects.toThrow(
        /unsupported export "LevelBoundary" in .*page[\\/]_layout\.tsx: LevelBoundary belongs to the root layout Akan\.js generates, which never reads one from an app's layout/,
      );
    });

    test("refuses a LevelBoundary export on a grouped root layout under the app's own, naming the grouped file", async () => {
      const app = await makeRouteValidationApp("nested-root-level-boundary", "export default {};\n", {
        "_layout.tsx": layoutSource,
        "(home)/_layout.tsx": levelBoundaryLayout,
      });

      await expect(app.getPageKeys({ refresh: true })).rejects.toThrow(
        /unsupported export "LevelBoundary" in .*page[\\/]\(home\)[\\/]_layout\.tsx: LevelBoundary belongs to the root layout Akan\.js generates/,
      );
    });
  });

  test("accepts head chain stages during page key discovery", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/demo/page/docs"), { recursive: true });
    await writeFile(path.join(root, "apps/demo/akan.config.ts"), "export default {};\n");
    await writeFile(
      path.join(root, "apps/demo/page/_layout.tsx"),
      [
        'import { rootLayout } from "akanjs/client";',
        "export default rootLayout().head(<title>Root</title>).render(({ children }) => children);",
        "",
      ].join("\n"),
    );
    await writeFile(
      path.join(root, "apps/demo/page/docs/_layout.tsx"),
      [
        'import { layout } from "akanjs/client";',
        "export default layout().head(async () => <title>Docs</title>).render(({ children }) => children);",
        "",
      ].join("\n"),
    );
    await writeFile(
      path.join(root, "apps/demo/page/docs/intro.tsx"),
      [
        'import { page } from "akanjs/client";',
        "export default page().head(<title>Intro</title>).render(() => null);",
        "",
      ].join("\n"),
    );

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const app = AppExecutor.from(workspace, "demo");

    await expect(app.getPageKeys({ refresh: true })).resolves.toEqual([
      "./_layout.tsx",
      "./docs/_layout.tsx",
      "./docs/intro.tsx",
    ]);
  });

  test("rejects a metadata route export during page key discovery", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/demo/page"), { recursive: true });
    await writeFile(path.join(root, "apps/demo/akan.config.ts"), "export default {};\n");
    await writeFile(
      path.join(root, "apps/demo/page/legacy.tsx"),
      ["export const metadata = { title: 'Legacy' };", "export default function Page() { return null; }", ""].join(
        "\n",
      ),
    );

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const app = AppExecutor.from(workspace, "demo");

    await expect(app.getPageKeys({ refresh: true })).rejects.toThrow('unsupported export "metadata"');
  });

  test("assigns start command ports from sorted app order", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    for (const key of ["PORT", "AKAN_DEV_PORT"]) delete process.env[key];

    await writeJson(path.join(root, "package.json"), rootPackageJson());
    for (const appName of ["minimal", "akan"]) {
      await mkdir(path.join(root, `apps/${appName}`), { recursive: true });
      await writeFile(
        path.join(root, `apps/${appName}/akan.config.ts`),
        [
          "export default {",
          `  routes: [{ basePath: "${appName}", domains: { debug: ["${appName}.local:8282"] } }],`,
          "};",
          "",
        ].join("\n"),
      );
    }

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const akan = AppExecutor.from(workspace, "akan");
    const minimal = AppExecutor.from(workspace, "minimal");

    const akanStart = await akan.prepareCommand("start");
    expect(akanStart.env.PORT).toBe("8282");
    expect(akanStart.env.AKAN_PUBLIC_CLIENT_PORT).toBe("8282");
    expect(akanStart.env.AKAN_PUBLIC_SERVER_PORT).toBe("8282");

    const minimalStart = await minimal.prepareCommand("start");
    expect(minimalStart.env.PORT).toBe("8283");
    expect(minimalStart.env.AKAN_PUBLIC_CLIENT_PORT).toBe("8283");
    expect(minimalStart.env.AKAN_PUBLIC_SERVER_PORT).toBe("8283");

    process.env.PORT_OFFSET = "3";

    const offsetAkanStart = await akan.prepareCommand("start");
    expect(offsetAkanStart.env.PORT).toBe("8285");
    expect(offsetAkanStart.env.AKAN_PUBLIC_CLIENT_PORT).toBe("8285");
    expect(offsetAkanStart.env.AKAN_PUBLIC_SERVER_PORT).toBe("8285");

    const offsetMinimalStart = await minimal.prepareCommand("start");
    expect(offsetMinimalStart.env.PORT).toBe("8286");
    expect(offsetMinimalStart.env.AKAN_PUBLIC_CLIENT_PORT).toBe("8286");
    expect(offsetMinimalStart.env.AKAN_PUBLIC_SERVER_PORT).toBe("8286");
  });

  test("pins the start command to development so an ambient NODE_ENV cannot pick the production router", async () => {
    const root = await makeTempRoot();
    process.env.AKAN_PUBLIC_REPO_NAME = "repo";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    await mkdir(path.join(root, "apps/ambient"), { recursive: true });
    await writeFile(path.join(root, "apps/ambient/akan.config.ts"), "export default {};\n");

    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
      const started = await AppExecutor.from(workspace, "ambient").prepareCommand("start");
      expect(started.env.NODE_ENV).toBe("development");
      // The builder runs in this process and bakes NODE_ENV into the dev bundles it emits.
      expect(process.env.NODE_ENV).toBe("development");
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }
  });
});

describe("PkgExecutor package generation", () => {
  test("generates dist package metadata from root dependency versions, leaving the source manifest alone", async () => {
    const root = await makeTempRoot();
    await writeJson(path.join(root, "package.json"), rootPackageJson());
    const sourcePackageJson = {
      name: "@sample/tool",
      version: "0.1.0",
      description: "tool",
      exports: { "./extra": { import: "./extra.ts" } },
      peerDependencies: { react: "19.0.0" },
      peerDependenciesMeta: { react: { optional: true } },
      optionalDependencies: { "@sample/native": "1.0.0" },
    };
    await writeJson(path.join(root, "pkgs/@sample/tool/package.json"), sourcePackageJson);

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const pkg = PkgExecutor.from(workspace, "@sample/tool");
    const distPackageJson = await pkg.generateDistPackageJson(["lodash"], ["typescript"]);

    expect(distPackageJson).toMatchObject({
      name: "@sample/tool",
      type: "module",
      engines: { bun: ">=1.5.0" },
      dependencies: { lodash: "4.0.0" },
      devDependencies: { typescript: "6.0.0" },
      peerDependencies: { react: "19.0.0" },
      peerDependenciesMeta: { react: { optional: true } },
      optionalDependencies: { "@sample/native": "1.0.0" },
    });
    expect(distPackageJson.exports?.["."]).toEqual({
      import: "./index.ts",
      types: "./index.ts",
      default: "./index.ts",
    });
    expect(await Bun.file(path.join(root, "dist/pkgs/@sample/tool/package.json")).json()).toEqual(distPackageJson);
    expect(await Bun.file(path.join(root, "pkgs/@sample/tool/package.json")).json()).toEqual(sourcePackageJson);
  });

  test("names a sibling the root links as workspace:* at the sibling's own version", async () => {
    const root = await makeTempRoot();
    await writeJson(
      path.join(root, "package.json"),
      rootPackageJson({ devDependencies: { typescript: "6.0.0", "@sample/core": "workspace:*" } }),
    );
    await writeJson(path.join(root, "pkgs/@sample/core/package.json"), { name: "@sample/core", version: "0.2.0" });
    await writeJson(path.join(root, "pkgs/@sample/tool/package.json"), { name: "@sample/tool", version: "0.2.0" });

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const distPackageJson = await PkgExecutor.from(workspace, "@sample/tool").generateDistPackageJson(["@sample/core"]);

    expect(distPackageJson.dependencies).toEqual({ "@sample/core": "0.2.0" });
  });
});

describe("scan info construction", () => {
  test("indexes database, service, and scalar file conventions from prepared scan results", () => {
    const root = "/workspace";
    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const app = AppExecutor.from(workspace, "demo");
    const config = new AkanAppConfig(
      app,
      [],
      rootPackageJson(),
      {},
      {
        repoName: "repo",
        serveDomain: "example.com",
        env: "debug",
        portOffset: 0,
        workspaceRoot: root,
      },
    );

    const info = new AppInfo(
      app,
      {
        name: "demo",
        type: "app",
        repoName: "repo",
        serveDomain: "example.com",
        akanConfig: config,
        files: {
          constant: { databases: ["post"], scalars: ["money"] },
          dictionary: { databases: ["post"], services: ["auth"], scalars: ["money"] },
          document: { databases: ["post"], scalars: ["money"] },
          service: { databases: ["post"], services: ["auth"] },
          signal: { databases: ["post"], services: ["auth"] },
          store: { databases: [], services: [] },
          template: { databases: [], services: [], scalars: [] },
          unit: { databases: [], services: [], scalars: [] },
          util: { databases: [], services: [], scalars: [] },
          view: { databases: [], services: [], scalars: [] },
          zone: { databases: [], services: [], scalars: [] },
        },
        libDeps: [],
        pkgDeps: [],
        dependencies: [],
        devDependencies: [],
        routes: ["./_index.tsx"],
      },
      [],
    );

    expect(info.getDatabaseModules()).toEqual(["post"]);
    expect(info.getServiceModules()).toEqual(["auth"]);
    expect(info.getScalarModules()).toEqual(["money"]);
    expect(info.file.constant.databases.has("post")).toBe(true);
    expect(info.file.dictionary.services.has("auth")).toBe(true);
    expect(info.file.document.scalars.has("money")).toBe(true);
  });

  test("lists script/migration by id with a checksum that ignores line endings and a BOM, and skips tests", async () => {
    const { root, app } = trackRoot(await createTempApp("migrating"));
    expect(await AppInfo.scanMigrations(app)).toEqual([]);
    const dir = path.join(root, "apps", "migrating", "script", "migration");
    await writeText(path.join(dir, "202610211000_ownership.ts"), "export default 1;\r\nexport const a = 2;\r\n");
    await writeText(path.join(dir, "202609010900_backfill.ts"), "export default 1;\n");
    await writeText(path.join(dir, "202609010900_backfill.test.ts"), "test;\n");
    await writeText(path.join(dir, "202609010900_backfill.d.ts"), "export {};\n");
    await writeText(path.join(dir, "README.md"), "# notes\n");
    await writeText(path.join(root, "apps", "migrating", "script", "seed.ts"), "export {};\n");

    const scanned = await AppInfo.scanMigrations(app);
    expect(scanned.map(({ id }) => id)).toEqual(["202609010900_backfill", "202610211000_ownership"]);
    await writeText(path.join(dir, "202610211000_ownership.ts"), "export default 1;\nexport const a = 2;\n");
    expect(await AppInfo.scanMigrations(app)).toEqual(scanned);
    await writeText(path.join(dir, "202610211000_ownership.ts"), "\uFEFFexport default 1;\nexport const a = 2;\n");
    expect(await AppInfo.scanMigrations(app)).toEqual(scanned);
    expect(scanned[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);

    await writeText(path.join(dir, "fixOwners.ts"), "export default 1;\n");
    await expect(AppInfo.scanMigrations(app)).rejects.toThrow("akan create-migration");
  });
});

describe("WorkspaceExecutor listing", () => {
  test("lists apps, libs and pkgs in name order", async () => {
    const root = await makeTempRoot();
    for (const app of ["zeta", "alpha", "mid"]) await writeText(path.join(root, "apps", app, "akan.config.ts"), "");
    for (const lib of ["util", "shared"]) await writeText(path.join(root, "libs", lib, "akan.config.ts"), "");
    for (const pkg of ["zeta-tool", "@sample/tool", "akanjs"])
      await writeJson(path.join(root, "pkgs", pkg, "package.json"), { name: pkg });

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    expect(await workspace.getExecs()).toEqual([
      ["alpha", "mid", "zeta"],
      ["shared", "util"],
      ["@sample/tool", "akanjs", "zeta-tool"],
    ]);
  });

  test("never takes a scratch workspace under a local/ folder for a package, app or lib", async () => {
    const root = await makeTempRoot();
    await writeJson(path.join(root, "pkgs/@akanjs/devkit/package.json"), { name: "@akanjs/devkit" });
    await writeJson(path.join(root, "pkgs/@akanjs/devkit/local/akan-cli-x/package.json"), { name: "repo" });
    await writeText(path.join(root, "apps/portal/akan.config.ts"), "");
    await writeText(path.join(root, "libs/util/local/akan-cli-y/akan.config.ts"), "");

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    expect(await workspace.getExecs()).toEqual([["portal"], [], ["@akanjs/devkit"]]);
  });
});

describe("SysExecutor module listing", () => {
  test("lists only the module folders that hold the module's own file", async () => {
    const root = await makeTempRoot();
    const lib = path.join(root, "apps/modlist/lib");
    for (const file of [
      "cnst.ts",
      "post/post.constant.ts",
      "post/Post.View.tsx",
      "post/Post.Unit.tsx",
      "draft/draft.document.ts",
      "_auth/auth.service.ts",
      "_notes/notes.md",
      "__scalar/money/money.constant.ts",
      "__scalar/stale/stale.dictionary.ts",
    ])
      await writeText(path.join(lib, file), "export {};\n");

    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    const app = AppExecutor.from(workspace, "modlist");
    expect(await app.getDatabaseModules()).toEqual(["post"]);
    expect(await app.getServiceModules()).toEqual(["_auth"]);
    expect(await app.getScalarModules()).toEqual(["money"]);
  });
});

interface ScannableLibOptions {
  root?: Pick<PackageJson, "dependencies" | "devDependencies">;
  manifest?: Partial<PackageJson>;
  config?: string;
  files?: Record<string, string>;
}

const createScannableLib = async (
  libName: string,
  { root = {}, manifest = {}, config = "export default {};\n", files = {} }: ScannableLibOptions = {},
) => {
  const temp = trackRoot(await createTempLib(libName));
  const libDir = path.join(temp.root, "libs", libName);
  await writeJson(path.join(temp.root, "package.json"), {
    name: "repo",
    version: "1.0.0",
    description: "repo",
    ...root,
  });
  await writeJson(path.join(libDir, "package.json"), {
    type: "module",
    name: `@${libName}`,
    version: "0.0.1",
    ...manifest,
  });
  await writeJson(path.join(libDir, "tsconfig.json"), { compilerOptions: { target: "ESNext", paths: {} } });
  await writeText(path.join(libDir, "akan.config.ts"), config);
  await mkdir(path.join(libDir, "lib", "__scalar"), { recursive: true });
  const libFiles = { "env/env.server.testing.ts": "export const env = {};\n", ...files };
  for (const [file, content] of Object.entries(libFiles)) await writeText(path.join(libDir, file), content);
  return { ...temp, libDir };
};

describe("SysExecutor scan", () => {
  test("gives a facet folder with nothing to export an empty barrel, so a barrel a deleted file left heals", async () => {
    const { lib } = await createScannableLib("barrelheal", {
      files: {
        "common/index.ts": 'export * from "./commonLogic";\n',
        "webkit/thing.helper.ts": "export const thing = 1;\n",
      },
    });

    await lib.scan();

    expect(await lib.readFile("common/index.ts")).toBe("export {};\n");
    expect(await lib.readFile("webkit/index.ts")).toBe("export {};\n");
    expect(await lib.exists("ui")).toBe(false);
  });

  test("imports into the generated lib/dict.ts and lib/srv.ts only the helpers their code calls", async () => {
    const { lib: bare } = await createScannableLib("nomodulelib");
    await bare.scan();
    expect(await bare.readFile("lib/dict.ts")).toContain(
      'import { makeDictionary, makeTrans, dictionary as base } from "akanjs/dictionary";',
    );
    const bareSrv = await bare.readFile("lib/srv.ts");
    for (const unused of ["ServiceModel", '"./cnst"', '"./db"']) expect(bareSrv).not.toContain(unused);

    const { lib: full } = await createScannableLib("allmodulelib", {
      files: {
        "lib/post/post.constant.ts": "export class Post {}\n",
        "lib/post/post.service.ts": "export class PostService {}\n",
        "lib/_mail/mail.service.ts": "export class MailService {}\n",
        "lib/_mail/mail.dictionary.ts": "export const dictionary = {};\n",
        "lib/__scalar/money/money.constant.ts": "export class Money {}\n",
      },
    });
    await full.scan();
    expect(await full.readFile("lib/dict.ts")).toContain(
      "import { makeDictionary, makeTrans, registerScalarTrans, registerServiceTrans, registerModelTrans, dictionary as base }",
    );
    const fullSrv = await full.readFile("lib/srv.ts");
    expect(fullSrv).toContain('import { ServiceModel } from "akanjs/service";');
    expect(fullSrv).toContain('import * as cnst from "./cnst";\nimport * as db from "./db";');
  });

  test("gives a service module with no signal an empty one in lib/sig.ts, and one with no dictionary none in lib/dict.ts", async () => {
    const { lib } = await createScannableLib("servicedictlib", {
      files: {
        "lib/_bare/bare.service.ts": "export class BareService {}\n",
        "lib/_texts/texts.service.ts": "export class TextsService {}\n",
        "lib/_texts/texts.dictionary.ts": "export const dictionary = {};\n",
      },
    });
    await lib.scan();
    const dict = await lib.readFile("lib/dict.ts");
    expect(dict).not.toContain("_bare/");
    expect(dict).not.toContain("texts.signal");
    expect(dict).toContain('texts: registerServiceTrans<"texts", never, typeof texts.dictionary>(texts.dictionary)');
    const sig = await lib.readFile("lib/sig.ts");
    expect(sig).not.toContain("bare.signal");
    expect(sig).toContain("class BareEndpoint extends endpoint(srv.bare, () => ({})) {}");
    expect(sig).toContain(
      'SignalRegistry.registerService("bare" as const, BareInternal, BareEndpoint, Bare, "servicedictlib")',
    );
    expect(await lib.readFile("server.ts")).toContain("{ service: srv.bare, signal: sig.bare },");
  });

  test("writes barrels, module indexes and akan.lib.json in a form bun fmt leaves as it is", async () => {
    const component = "export const C = () => null;\n";
    const uiFiles = ["QRCode", "Qa", "SSOButton", "Select", "Icon10", "Icon2"].map((name) => [
      `ui/${name}.tsx`,
      component,
    ]);
    const srvkitFiles = ["aB", "aa", "a10", "a9"].map((name) => [`srvkit/${name}.ts`, "export const x = 1;\n"]);
    const moduleFiles = ["Template", "Unit", "View"].map((role) => [`lib/post/Post.${role}.tsx`, component]);
    const { root, lib, libDir } = await createScannableLib("fmtstable", {
      files: Object.fromEntries([
        ...uiFiles,
        ...srvkitFiles,
        ...moduleFiles,
        ["lib/post/post.constant.ts", "export class Post {}\n"],
      ]),
    });
    await lib.scan();

    expect(await lib.readFile("ui/index.ts")).toBe(
      ["Icon2", "Icon10", "Qa", "QRCode", "Select", "SSOButton"].map((name) => `export * from "./${name}";\n`).join(""),
    );
    expect(await lib.readFile("srvkit/index.ts")).toBe(
      ["a9", "a10", "aa", "aB"].map((name) => `export * from "./${name}";\n`).join(""),
    );
    for (const file of [
      "ui/index.ts",
      "srvkit/index.ts",
      "lib/post/index.ts",
      "akan.lib.json",
      "env/env.server.type.ts",
    ]) {
      const generated = await lib.readFile(file);
      expect(await formatWithBun(generated, `libs/fmtstable/${file}`)).toBe(generated);
    }
    const devSync = new DevGeneratedIndexSync({ workspaceRoot: root });
    const events = ["ui/QRCode.tsx", "srvkit/a9.ts", "lib/post"].map((file) => path.join(libDir, file));
    expect(await devSync.syncForBatch(events)).toEqual({ changedFiles: [], errors: [] });
  }, 30_000);

  test("writes env.server.type.ts in a form bun fmt leaves as it is, spreading libs in dependency order", async () => {
    const { default: getContent } = (await import("../templates/env/_env.server.type")) as {
      default: (scanInfo: unknown) => { content: string };
    };
    const libs = ["util", "shared", "shopAdmin", "shop", "a10", "a9"];
    const { content } = getContent({ getLibs: () => libs });

    expect(await formatWithBun(content, "apps/fmtstable/env/env.server.type.ts")).toBe(content);
    expect([...content.matchAll(/\.\.\.(\w+)Option/g)].map(([, lib]) => lib)).toEqual(libs);
  });

  test("removes a module folder holding only its generated index.ts, names it, and keeps every other folder", async () => {
    const leftoverOf = (Model: string, types: string[]) =>
      `${types.map((type) => `import * as ${type} from "./${Model}.${type}";`).join("\n")}\n\nexport const ${Model} = { ${types.join(", ")} };\n`;
    const leftover = leftoverOf("Person", ["Template", "Unit", "Util", "View", "Zone"]);
    const { lib, libDir } = await createScannableLib("leftovermodules", {
      files: {
        "lib/person/index.ts": leftover,
        "lib/_camera/index.ts": leftoverOf("Camera", ["Util", "Zone"]),
        "lib/__scalar/address/index.ts": leftoverOf("Address", ["Unit"]),
        "lib/_kept/index.ts": leftover,
        "lib/_kept/kept.service.ts": "export const kept = 1;\n",
        "lib/noted/index.ts": leftover,
        "lib/noted/.gitkeep": "",
        "lib/_written/index.ts": 'export const written = "by hand";\n',
        "lib/_reexport/index.ts": 'export * from "./person.constant";\n',
      },
    });
    await mkdir(path.join(libDir, "lib", "empty"));
    const linked = path.join(libDir, "..", "leftovermodules-linked");
    await mkdir(linked);
    await writeFile(path.join(linked, "index.ts"), leftover);
    await symlink(linked, path.join(libDir, "lib", "_linked"));
    const info = spyOn(lib.logger, "info").mockImplementation(() => undefined);

    await lib.scan();

    for (const dir of ["lib/person", "lib/_camera", "lib/__scalar/address"])
      expect(existsSync(path.join(libDir, dir))).toBe(false);
    for (const kept of [
      "lib/_kept/kept.service.ts",
      "lib/noted/.gitkeep",
      "lib/empty",
      "lib/__scalar",
      "lib/_written/index.ts",
      "lib/_reexport/index.ts",
      "lib/_linked/index.ts",
    ])
      expect(existsSync(path.join(libDir, kept))).toBe(true);
    expect(info.mock.calls.map(([message]) => message).sort()).toEqual([
      "Removed libs/leftovermodules/lib/__scalar/address: its generated index.ts was all that was left of the module",
      "Removed libs/leftovermodules/lib/_camera: its generated index.ts was all that was left of the module",
      "Removed libs/leftovermodules/lib/_kept/index.ts: no component file is left for it to export",
      "Removed libs/leftovermodules/lib/noted/index.ts: no component file is left for it to export",
      "Removed libs/leftovermodules/lib/person: its generated index.ts was all that was left of the module",
    ]);
  });

  test("removes a generated index.ts whose module lost every component file, keeping the module's other files", async () => {
    const indexOf = (Model: string, types: string[]) =>
      `${types.map((type) => `import * as ${type} from "./${Model}.${type}";`).join("\n")}\n\nexport const ${Model} = { ${types.join(", ")} };\n`;
    const component = "export const C = () => null;\n";
    const { lib, libDir } = await createScannableLib("componentless", {
      files: {
        "lib/_audit/index.ts": indexOf("Audit", ["Util", "Zone"]),
        "lib/_audit/audit.service.ts": "export const audit = 1;\n",
        "lib/_audit/audit.abstract.md": "# audit\n",
        "lib/person/index.ts": indexOf("Person", ["Template", "Unit", "View"]),
        "lib/person/person.constant.ts": "export class Person {}\n",
        "lib/__scalar/address/index.ts": indexOf("Address", ["Unit"]),
        "lib/__scalar/address/address.constant.ts": "export class Address {}\n",
        "lib/_noted/index.ts": 'export const noted = "by hand";\n',
        "lib/_noted/noted.service.ts": "export const noted = 1;\n",
        "lib/post/index.ts": indexOf("Post", ["Template", "Unit"]),
        "lib/post/post.constant.ts": "export class Post {}\n",
        "lib/post/Post.Unit.tsx": component,
      },
    });
    const info = spyOn(lib.logger, "info").mockImplementation(() => undefined);

    await lib.scan();

    for (const gone of ["lib/_audit/index.ts", "lib/person/index.ts", "lib/__scalar/address/index.ts"])
      expect(existsSync(path.join(libDir, gone))).toBe(false);
    for (const kept of [
      "lib/_audit/audit.service.ts",
      "lib/_audit/audit.abstract.md",
      "lib/person/person.constant.ts",
      "lib/__scalar/address/address.constant.ts",
      "lib/_noted/index.ts",
      "lib/_noted/noted.service.ts",
      "lib/post/Post.Unit.tsx",
    ])
      expect(existsSync(path.join(libDir, kept))).toBe(true);
    expect(await lib.readFile("lib/post/index.ts")).toBe(indexOf("Post", ["Unit"]));
    expect(info.mock.calls.map(([message]) => message).sort()).toEqual([
      "Removed libs/componentless/lib/__scalar/address/index.ts: no component file is left for it to export",
      "Removed libs/componentless/lib/_audit/index.ts: no component file is left for it to export",
      "Removed libs/componentless/lib/person/index.ts: no component file is left for it to export",
    ]);
  });

  test("refuses a hand-written ui/index.tsx beside the generated barrel, naming the file and the fix", async () => {
    const { lib } = await createScannableLib("shadowedbarrel", {
      files: {
        "ui/Chat.tsx": "export const Chat = () => null;\n",
        "ui/index.tsx": 'export { Chat } from "./Chat";\n',
        "ui/Page/index.tsx": 'export { Inner } from "./Inner";\n',
        "ui/Page/index_.tsx": '"use client";\nexport { Inner } from "./Inner";\n',
      },
    });

    const error = await lib.scan().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    const { message } = error as Error;
    expect(message).toContain("libs/shadowedbarrel/ui/index.tsx: shadows the generated ui/index.ts");
    expect(message).toContain("Delete it");
    expect(message).not.toContain("ui/Page/");
  });
});

describe("SysExecutor dependency sync", () => {
  const root: Pick<PackageJson, "dependencies" | "devDependencies"> = {
    dependencies: {
      chalk: "^5.6.2",
      esbuild: "^0.25.0",
      lodash: "^4.17.21",
      react: "19.3.0",
      "react-dom": "19.3.0",
      sharp: "^0.34.0",
      zod: "3.25.76",
    },
    devDependencies: { dayjs: "^1.11.20", "happy-dom": "20.11.2", typescript: "^6.0.3" },
  };
  const readManifest = async (libDir: string) =>
    (await Bun.file(path.join(libDir, "package.json")).json()) as PackageJson;
  const silenced = (lib: LibExecutor) => ({
    info: spyOn(lib.logger, "info").mockImplementation(() => undefined),
    warn: spyOn(lib.logger, "warn").mockImplementation(() => undefined),
  });

  test("prunes what the root declares and nothing imports, and keeps and warns once about what it does not", async () => {
    const { lib, libDir } = await createScannableLib("prunedeps", {
      root,
      manifest: {
        dependencies: { lodash: "^4.0.0", "react-dom": "19.2.6", "left-pad": "^1.3.0", "is-odd": "^3.0.1" },
        devDependencies: {},
      },
      files: { "srvkit/pad.ts": 'import padStart from "lodash/padStart";\nexport const pad = padStart;\n' },
    });
    const { info, warn } = silenced(lib);

    await lib.scan();

    expect((await readManifest(libDir)).dependencies).toEqual({
      lodash: "^4.17.21",
      "left-pad": "^1.3.0",
      "is-odd": "^3.0.1",
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0]?.[0]).toContain(": react-dom (");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("libs/prunedeps/package.json lists left-pad, is-odd");
  });

  test("keeps what externalLibs, trustedDependencies or akan.keepDependencies names", async () => {
    const akan = { keepDependencies: ["chalk"] };
    const { lib, libDir } = await createScannableLib("keptdeps", {
      root,
      config: 'export default { externalLibs: ["sharp"], trustedDependencies: ["esbuild"] };\n',
      manifest: {
        dependencies: { sharp: "^0.33.0", esbuild: "^0.24.0", chalk: "^5.0.0", "react-dom": "19.2.6" },
        devDependencies: {},
        akan,
      },
    });
    silenced(lib);

    await lib.scan();

    const manifest = await readManifest(libDir);
    expect(manifest.dependencies).toEqual({ sharp: "^0.34.0", esbuild: "^0.25.0", chalk: "^5.6.2" });
    expect(manifest.akan).toEqual(akan);
  });

  test("gives every surviving entry the root version, leaving peer, optional and the akan source alone", async () => {
    const untouched = {
      peerDependencies: { react: "^19.0.0" },
      optionalDependencies: { fsevents: "^2.3.3" },
      akan: { source: { origin: "akanjs", sha: "3.0.0", hash: "0f0f", syncedAt: "2026-01-01T00:00:00.000Z" } },
    };
    const { lib, libDir } = await createScannableLib("realigneddeps", {
      root,
      manifest: {
        dependencies: { react: "19.2.7", lodash: "^4.0.0" },
        devDependencies: { dayjs: "^1.11.13" },
        ...untouched,
      },
      files: {
        "ui/Thing.tsx": 'import { useState } from "react";\nexport const Thing = () => useState(0);\n',
        "srvkit/pick.ts": 'import pick from "lodash/pick";\nexport const pickOf = pick;\n',
      },
    });
    silenced(lib);

    await lib.scan();

    const manifest = await readManifest(libDir);
    expect(manifest.dependencies).toEqual({ react: "19.3.0", lodash: "^4.17.21" });
    expect(manifest.devDependencies).toEqual({ dayjs: "^1.11.20" });
    expect(manifest).toMatchObject(untouched);
  });

  test("keeps the existing order, appends new names sorted, and a second scan rewrites nothing", async () => {
    const { lib, libDir } = await createScannableLib("ordereddeps", {
      root,
      manifest: { dependencies: { zod: "3.25.76", lodash: "^4.17.21" }, devDependencies: {} },
      files: {
        "srvkit/uses.ts": [
          'import { z } from "zod";',
          'import chunk from "lodash/chunk";',
          'import { createElement } from "react";',
          'import chalk from "chalk";',
          "export const uses = [z, chunk, createElement, chalk];",
          "",
        ].join("\n"),
      },
    });
    silenced(lib);

    await lib.scan();
    const manifestFile = path.join(libDir, "package.json");
    const [first, { mtimeMs }] = await Promise.all([readFile(manifestFile, "utf8"), stat(manifestFile)]);
    expect(Object.keys((JSON.parse(first) as PackageJson).dependencies ?? {})).toEqual([
      "zod",
      "lodash",
      "chalk",
      "react",
    ]);

    await lib.scan({ refresh: true });
    expect(await readFile(manifestFile, "utf8")).toBe(first);
    expect((await stat(manifestFile)).mtimeMs).toBe(mtimeMs);
  });

  test("moves a type-only import to devDependencies", async () => {
    const { lib, libDir } = await createScannableLib("typeonlydeps", {
      root,
      manifest: { dependencies: { zod: "3.25.76" }, devDependencies: {} },
      files: { "common/schema.ts": 'import type { ZodType } from "zod";\nexport type Schema = ZodType;\n' },
    });
    silenced(lib);

    await lib.scan();

    const manifest = await readManifest(libDir);
    expect(manifest.dependencies).toEqual({});
    expect(manifest.devDependencies).toEqual({ zod: "3.25.76" });
  });

  test("leaves a runtime import the root lists only in devDependencies in devDependencies", async () => {
    const { lib, libDir } = await createScannableLib("devonlydeps", {
      root,
      manifest: { dependencies: {}, devDependencies: { "happy-dom": "20.0.0" } },
      files: {
        "srvkit/dom.ts": 'import { Window } from "happy-dom";\nexport const createWindow = () => new Window();\n',
      },
    });
    silenced(lib);

    await lib.scan();

    const manifest = await readManifest(libDir);
    expect(manifest.dependencies).toEqual({});
    expect(manifest.devDependencies).toEqual({ "happy-dom": "20.11.2" });
  });

  test("has written the manifest by the time scan returns", async () => {
    const { lib, libDir } = await createScannableLib("settleddeps", {
      root,
      manifest: { dependencies: { "react-dom": "19.2.6" }, devDependencies: {} },
      files: { "srvkit/pick.ts": 'import pick from "lodash/pick";\nexport const pickOf = pick;\n' },
    });
    silenced(lib);

    await lib.scan({ writeLib: false });

    expect((await readManifest(libDir)).dependencies).toEqual({ lodash: "^4.17.21" });
  });
});
