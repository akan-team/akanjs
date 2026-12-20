import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CloudApi, CloudHttpError, GlobalConfig, PipelineSecrets } from "@akanjs/devkit/cloud";
import { CommandContainer, ExitCodeError, getArgMetas, getTargetMetas } from "@akanjs/devkit/command";
import { AppExecutor } from "@akanjs/devkit/executors";
import { DesktopRelease, NativeApp, type NativeUpdatePack } from "@akanjs/devkit/mobile";
import { PlatformTestRun } from "@akanjs/devkit/platformTest/PlatformTestRun";
import {
  createCallRecorder,
  createFakeExecutor,
  makeCliTempWorkspace,
  tempRoots,
  writeJson,
  writeText,
} from "@akanjs/devkit/test/testHelpers";
import { DevEnv } from "@akanjs/devkit/workspace/devEnv";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { Logger } from "akanjs/common";
import * as nativeApi from "akanjs/native/api";
import { tarCommand } from "akanjs/server/lifecycle/hostPlatform";
import { AkanReleaseRunner } from "../maintainer/akanRelease.runner";
import { AkanReleaseScript } from "../maintainer/akanRelease.script";
import { CloudCommand } from "./cloud.command";
import { CloudRunner } from "./cloud.runner";
import { CloudScript } from "./cloud.script";
import { RemoteLogin } from "./remoteLogin";

const stubAppConfigs = (secretsByApp: Record<string, string[]>) =>
  spyOn(AppExecutor, "from").mockImplementation(
    (_executor, appName) => ({ getConfig: async () => ({ secrets: secretsByApp[appName] ?? [] }) }) as never,
  );

afterEach(() => {
  CommandContainer.clear();
  mock.restore();
});
const track = tempRoots();
const statusTexts: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  503: "Service Unavailable",
};
const httpError = (status: number, body: string) =>
  new CloudHttpError(status, statusTexts[status] ?? "", "/uploadSecret/project-1", body);
const makeTempRoot = async () => track(await makeCliTempWorkspace()).root;

describe("CloudCommand", () => {
  test("selects npm or local registry target instead of accepting raw registry URLs", async () => {
    const command = CommandContainer.get(CloudCommand);
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace");
    const previousRegistry = process.env.AKAN_NPM_REGISTRY;
    process.env.AKAN_NPM_REGISTRY = "http://127.0.0.1:4873";
    command.akanReleaseScript.deployAkan = async (...args) => recorder.record("deployAkan", ...args);

    try {
      const [, metas] = getArgMetas(CloudCommand, "deployAkan");
      const registryMeta = metas.find((meta) => meta.name === "registry");
      expect(registryMeta?.argsOption.enum).toContainEqual({ label: "npm", value: "npm" });
      expect(registryMeta?.argsOption.enum).toContainEqual({ label: "local", value: "local" });
      expect(registryMeta?.argsOption.enum).toHaveLength(2);
      expect(getArgMetas(CloudCommand, "update")[1].find((meta) => meta.name === "registry")?.argsOption.enum).toEqual([
        { label: "npm", value: "npm" },
        { label: "local", value: "local" },
      ]);

      const handler = getTargetMetas(CloudCommand).find((meta) => meta.key === "deployAkan")?.handler;
      await handler?.call(command, true, "npm", "linux,windows", null, false, null, workspace);
      await handler?.call(command, false, "local", "none", null, false, null, workspace);
      await handler?.call(command, false, "npm", "none", "rc", false, "/tmp/packs", workspace);
    } finally {
      if (previousRegistry === undefined) delete process.env.AKAN_NPM_REGISTRY;
      else process.env.AKAN_NPM_REGISTRY = previousRegistry;
    }

    expect(recorder.calls).toEqual([
      {
        name: "deployAkan",
        args: [
          workspace,
          {
            test: true,
            registryUrl: undefined,
            platforms: ["linux", "windows"],
            prerelease: null,
            yes: false,
            packTo: null,
          },
        ],
      },
      {
        name: "deployAkan",
        args: [
          workspace,
          {
            test: false,
            registryUrl: "http://127.0.0.1:4873",
            platforms: [],
            prerelease: null,
            yes: false,
            packTo: null,
          },
        ],
      },
      {
        name: "deployAkan",
        args: [
          workspace,
          { test: false, registryUrl: undefined, platforms: [], prerelease: "rc", yes: false, packTo: "/tmp/packs" },
        ],
      },
    ]);
  });
});

describe("CloudScript", () => {
  test("update delegates to runner then prints global CLI version", async () => {
    const script = CommandContainer.get(CloudScript);
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace", {}, recorder);
    script.cloudRunner.update = async (...args) => recorder.record("update", ...args);

    await script.update(workspace as never, "dev");

    expect(recorder.names()).toEqual(["workspace.spinning", "update", "spinner.succeed", "workspace.spawn"]);
    expect(recorder.calls.at(-1)?.args).toEqual(["akan", ["--version"], { stdio: "inherit" }]);
  });

  test("verifies dist packages before deploying Akan packages", async () => {
    const script = CommandContainer.get(AkanReleaseScript);
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace", {}, recorder);
    script.akanReleaseRunner.getAkanPkgs = async (...args) => {
      recorder.record("getAkanPkgs", ...args);
      return ["akanjs", "@akanjs/cli"];
    };
    script.packageScript.updateWorskpaceRootPackageJson = async (...args) =>
      recorder.record("updateRootPackageJson", ...args);
    script.applicationScript.test = async (...args) => recorder.record("test", ...args);
    script.packageScript.buildPackage = async (...args) => recorder.record("buildPackage", ...args);
    script.packageScript.verifyAkanPublishPackages = async (...args) =>
      recorder.record("verifyAkanPublishPackages", ...args);
    script.akanReleaseRunner.deployAkan = async (...args) => recorder.record("deployAkan", ...args);

    await script.deployAkan(workspace as never, { test: true, registryUrl: "http://127.0.0.1:4873" });

    expect(recorder.names()).toEqual([
      "getAkanPkgs",
      "updateRootPackageJson",
      "test",
      "test",
      "buildPackage",
      "buildPackage",
      "verifyAkanPublishPackages",
      "deployAkan",
    ]);
    expect(recorder.calls.at(-2)?.args).toEqual([workspace]);
    expect(recorder.calls.at(-1)?.args).toEqual([
      workspace,
      ["akanjs", "@akanjs/cli"],
      { registryUrl: "http://127.0.0.1:4873", prerelease: null, packTo: null, confirmPublish: true, npmLogin: true },
    ]);
  });

  test("an unattended deploy neither asks nor runs npm login", async () => {
    const script = CommandContainer.get(AkanReleaseScript);
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace", {}, recorder);
    script.akanReleaseRunner.getAkanPkgs = async () => ["akanjs"];
    script.packageScript.updateWorskpaceRootPackageJson = async () => undefined;
    script.packageScript.buildPackage = async () => undefined;
    script.packageScript.verifyAkanPublishPackages = async () => [];
    script.akanReleaseRunner.deployAkan = async (...args) => recorder.record("deployAkan", ...args);

    await script.deployAkan(workspace as never, { test: false, prerelease: "rc", yes: true });

    expect(recorder.calls.at(-1)?.args).toEqual([
      workspace,
      ["akanjs"],
      { registryUrl: undefined, prerelease: "rc", packTo: null, confirmPublish: false, npmLogin: false },
    ]);
  });
});

describe("AkanReleaseScript platform tests", () => {
  const stubDeploy = (recorder: ReturnType<typeof createCallRecorder>, { failLocalTest = false } = {}) => {
    const script = CommandContainer.get(AkanReleaseScript);
    script.akanReleaseRunner.getAkanPkgs = async () => ["akanjs"];
    script.packageScript.updateWorskpaceRootPackageJson = async () => undefined;
    script.akanReleaseRunner.startPlatformTests = async (...args) => {
      recorder.record("startPlatformTests", ...args);
      return "run" as never;
    };
    script.akanReleaseRunner.settlePlatformTests = async (...args) => {
      recorder.record("settlePlatformTests", ...args);
      return [];
    };
    script.applicationScript.test = async () => {
      recorder.record("test");
      if (failLocalTest) throw new Error("local suite failed");
    };
    script.packageScript.buildPackage = async () => recorder.record("buildPackage");
    script.packageScript.verifyAkanPublishPackages = async () => recorder.record("verify");
    script.akanReleaseRunner.deployAkan = async () => recorder.record("deployAkan");
    return script;
  };

  test("starts the remote platforms before the local suites and settles them before anything is built", async () => {
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace");
    await stubDeploy(recorder).deployAkan(workspace as never, { platforms: ["linux", "windows"] });

    expect(recorder.names()).toEqual([
      "startPlatformTests",
      "test",
      "settlePlatformTests",
      "buildPackage",
      "verify",
      "deployAkan",
    ]);
    expect(recorder.calls[0]?.args.slice(1)).toEqual([["linux", "windows"], ["akanjs"]]);
    expect(recorder.calls[2]?.args[1]).toEqual({ interactive: true, recordStreaks: true, checkDrift: true });
  });

  test("still settles the remote run when a local suite fails, without prompting, then fails the deploy", async () => {
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace");

    await expect(
      stubDeploy(recorder, { failLocalTest: true }).deployAkan(workspace as never, { platforms: ["linux"] }),
    ).rejects.toThrow("local suite failed");
    expect(recorder.names()).toEqual(["startPlatformTests", "test", "settlePlatformTests"]);
    expect(recorder.calls[2]?.args[1]).toEqual({ interactive: false, recordStreaks: false, checkDrift: true });
  });

  test("runs no remote platform when none is asked for", async () => {
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace");
    await stubDeploy(recorder).deployAkan(workspace as never, { platforms: [] });

    expect(recorder.names()).not.toContain("startPlatformTests");
  });
});

describe("CloudRunner", () => {
  test("update moves a workspace's @akanjs/cli and React peers with akanjs, and leaves other pins alone", async () => {
    const originalFetch = globalThis.fetch;
    const release = {
      "dist-tags": { rc: "9.9.9-rc.0" },
      versions: { "9.9.9-rc.0": {} },
      peerDependencies: {
        react: "19.9.0",
        "react-dom": "19.9.0",
        "react-server-dom-webpack": "19.9.0",
        typescript: "^7",
      },
    };
    const fetched: string[] = [];
    globalThis.fetch = mock(async (url: string) => {
      fetched.push(url);
      if (!url.endsWith("/9.9.9-rc.0"))
        return new Response(JSON.stringify({ "dist-tags": release["dist-tags"], versions: release.versions }));
      const served = { dist: { tarball: `${url}.tgz` } };
      return new Response(JSON.stringify(url.endsWith("/akanjs/9.9.9-rc.0") ? { ...release, ...served } : served));
    }) as never;
    const written: PackageJson[] = [];
    const workspace = createFakeExecutor("workspace", {
      exists: async () => true,
      getPackageJson: async () => ({
        name: "repo",
        version: "0.0.1",
        description: "repo",
        dependencies: {
          akanjs: "1.0.0",
          react: "19.0.0",
          "react-dom": "19.0.0",
          "react-server-dom-webpack": "19.0.0",
          chance: "1.0.0",
        },
        devDependencies: {
          "@akanjs/devkit": "1.0.0",
          "@akanjs/cli": "1.0.0",
          "@types/bun": "^1.4.0",
          typescript: "5.9.0",
        },
      }),
      setPackageJson: async (packageJson: PackageJson) => {
        written.push(packageJson);
      },
    });
    try {
      await new CloudRunner().update(workspace as never, "rc");
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(fetched).toContain("https://registry.npmjs.org/akanjs/9.9.9-rc.0");
    expect(written).toHaveLength(1);
    expect(written[0]?.dependencies).toEqual({
      akanjs: "9.9.9-rc.0",
      react: "19.9.0",
      "react-dom": "19.9.0",
      "react-server-dom-webpack": "19.9.0",
      chance: "1.0.0",
    });
    expect(written[0]?.devDependencies).toEqual({
      "@akanjs/devkit": "9.9.9-rc.0",
      "@akanjs/cli": "9.9.9-rc.0",
      "@types/bun": "^1.5.0",
      typescript: "5.9.0",
    });
  });

  test("update installs nothing and leaves package.json alone when the release's peers cannot be fetched", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string) =>
      url.endsWith("/akanjs/9.9.9-rc.0")
        ? new Response("unavailable", { status: 500 })
        : new Response(JSON.stringify({ "dist-tags": { rc: "9.9.9-rc.0" } })),
    ) as never;
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor(
      "workspace",
      {
        exists: async () => true,
        getPackageJson: async () => ({ name: "repo", version: "0.0.1", dependencies: { akanjs: "1.0.0" } }),
        setPackageJson: async (packageJson: PackageJson) => recorder.record("setPackageJson", packageJson),
      },
      recorder,
    );
    try {
      await expect(new CloudRunner().update(workspace as never, "rc")).rejects.toThrow("(500)");
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(recorder.names()).toEqual([]);
  });

  test("refuses a repository name the remote shell would split, before it asks for a server or runs ssh", async () => {
    const getRemoteEnvServers = spyOn(GlobalConfig, "getRemoteEnvServers");
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace", {}, recorder);
    for (const repoName of ["my repo", "repo;touch pwned", "..", "-rf"]) {
      spyOn(DevEnv, "read").mockReturnValue({ repoName } as never);
      await expect(new CloudRunner().uploadEnvByScp(workspace as never, "local/env.tar")).rejects.toThrow(
        "AKAN_PUBLIC_REPO_NAME",
      );
      await expect(new CloudRunner().downloadEnvByScp(workspace as never)).rejects.toThrow("AKAN_PUBLIC_REPO_NAME");
    }

    expect(getRemoteEnvServers).not.toHaveBeenCalled();
    expect(recorder.calls).toEqual([]);
  });

  test("login opens its session through CloudApi.fromHost, so one in its last hour is refreshed, not signed in again", async () => {
    const host = "https://cloud.test";
    const self = { id: "u1", nickname: "akan" };
    const fromHost = spyOn(CloudApi, "fromHost").mockResolvedValue({ host, getRemoteSelf: async () => self } as never);
    spyOn(GlobalConfig, "getHostConfig").mockResolvedValue({ host, auth: {} });
    spyOn(CloudApi.prototype, "getRemoteSelf").mockResolvedValue(self);
    const workspace = createFakeExecutor("workspace");

    expect(await new CloudRunner().login(host, workspace as never)).toBe(true);
    expect(fromHost).toHaveBeenCalledWith(workspace, host);
  });

  test("login signs in through the browser when the saved session cannot be checked, and ends signed in without the account", async () => {
    const host = "https://cloud.test";
    spyOn(CloudApi, "fromHost").mockResolvedValue({
      host,
      getRemoteSelf: async () => {
        throw new TypeError("Unable to connect");
      },
    } as never);
    const signIn = spyOn(RemoteLogin.prototype, "signIn").mockResolvedValue(null);
    const logs: string[] = [];
    spyOn(Logger, "rawLog").mockImplementation((msg = "") => {
      logs.push(msg);
    });

    expect(await new CloudRunner().login(host, createFakeExecutor("workspace") as never)).toBe(true);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(logs.join("\n")).toContain("The session is saved");
  });

  test("login signs in again when the saved session lost its refresh token and is due, though its jwt still works", async () => {
    const host = "https://cloud.test";
    const getRemoteSelf = mock(async () => ({ id: "u1", nickname: "akan" }));
    spyOn(CloudApi, "fromHost").mockResolvedValue({ host, needsSignIn: true, getRemoteSelf } as never);
    const signIn = spyOn(RemoteLogin.prototype, "signIn").mockResolvedValue({ id: "u1", nickname: "akan" });
    const logs: string[] = [];
    spyOn(Logger, "rawLog").mockImplementation((msg = "") => {
      logs.push(msg);
    });

    expect(await new CloudRunner().login(host, createFakeExecutor("workspace") as never)).toBe(true);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(getRemoteSelf).not.toHaveBeenCalled();
    expect(logs.join("\n")).not.toContain("Already logged in");
  });

  test("logout clears a saved session that never read its account", async () => {
    const host = "https://cloud.test";
    spyOn(GlobalConfig, "getHostConfig").mockResolvedValue({
      host,
      auth: { accessToken: { jwt: "jwt-1", refreshToken: "refresh-1", expiresAt: null } },
    });
    const setHostConfig = spyOn(GlobalConfig, "setHostConfig").mockResolvedValue();
    spyOn(Logger, "rawLog").mockImplementation(() => undefined);

    await new CloudRunner().logout(host);

    expect(setHostConfig).toHaveBeenCalledWith({ host });
  });

  test("filters Akan packages from workspace package list", async () => {
    const workspace = {
      getPkgs: async () => ["akanjs", "create-akan-workspace", "@sample/tool"],
      readJson: async () => ({}),
    };

    await expect(new AkanReleaseRunner().getAkanPkgs(workspace as never)).resolves.toEqual([
      "akanjs",
      "create-akan-workspace",
    ]);
  });

  test("leaves out a private Akan package, which ships inside another one's dist", async () => {
    const workspace = {
      getPkgs: async () => ["akanjs", "@akanjs/cli", "@akanjs/native"],
      readJson: async (filePath: string) => (filePath === "pkgs/@akanjs/native/package.json" ? { private: true } : {}),
    };

    await expect(new AkanReleaseRunner().getAkanPkgs(workspace as never)).resolves.toEqual(["akanjs", "@akanjs/cli"]);
  });

  test("update installs the package that ships the akan binary at the requested tag", async () => {
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor("workspace", { exists: async () => false }, recorder);

    await new CloudRunner().update(workspace as never, "dev");

    expect(recorder.calls).toEqual([
      { name: "workspace.spawn", args: ["bun", ["add", "-g", "@akanjs/cli@dev"], { env: process.env }] },
    ]);
  });

  test("publishes to a custom registry and normalizes internal Akan dependency versions", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ "dist-tags": { rc: "2.1.0-rc.10" } }))) as never;
    const recorder = createCallRecorder();
    const files = new Map<string, unknown>([
      ["pkgs/akanjs/package.json", { name: "akanjs", version: "2.1.0-rc.10" }],
      [
        "pkgs/@akanjs/cli/package.json",
        {
          name: "@akanjs/cli",
          version: "2.1.0-rc.10",
          dependencies: { akanjs: "2.1.0-rc.9" },
        },
      ],
      ["dist/pkgs/akanjs/package.json", { name: "akanjs", version: "2.1.0-rc.10" }],
      [
        "dist/pkgs/@akanjs/cli/package.json",
        {
          name: "@akanjs/cli",
          version: "2.1.0-rc.10",
          dependencies: { akanjs: "2.1.0-rc.9" },
        },
      ],
    ]);
    const workspace = createFakeExecutor(
      "workspace",
      {
        workspaceRoot: "/repo",
        readJson: async (path: string) => files.get(path),
        writeFile: async (path: string, content: string) => files.set(path, JSON.parse(content)),
        writeJson: async (path: string, content: unknown) => files.set(path, content),
      },
      recorder,
    );

    try {
      await new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs", "@akanjs/cli"], {
        registryUrl: "http://127.0.0.1:4873/",
        confirmPublish: false,
        tag: "rc",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(files.get("dist/pkgs/@akanjs/cli/package.json")).toMatchObject({
      version: "2.1.0-rc.11",
      dependencies: { akanjs: "2.1.0-rc.11" },
    });
    expect(recorder.calls.filter((call) => call.name === "workspace.spawn").map((call) => call.args)).toEqual([
      [
        "npm",
        [
          "publish",
          "--tag",
          "rc",
          "--registry",
          "http://127.0.0.1:4873",
          "--//127.0.0.1:4873/:_authToken=akan-local-registry",
        ],
        {
          cwd: path.join("/repo", "dist/pkgs", "akanjs"),
          env: expect.objectContaining({
            AKAN_NPM_REGISTRY: "http://127.0.0.1:4873",
            NPM_CONFIG_REGISTRY: "http://127.0.0.1:4873",
          }),
          stdio: "inherit",
        },
      ],
      [
        "npm",
        [
          "publish",
          "--tag",
          "rc",
          "--registry",
          "http://127.0.0.1:4873",
          "--//127.0.0.1:4873/:_authToken=akan-local-registry",
        ],
        {
          cwd: path.join("/repo", "dist/pkgs", "@akanjs/cli"),
          env: expect.objectContaining({
            AKAN_NPM_REGISTRY: "http://127.0.0.1:4873",
            NPM_CONFIG_REGISTRY: "http://127.0.0.1:4873",
          }),
          stdio: "inherit",
        },
      ],
    ]);
  });

  test("writes each package.json it versions as the formatter prints it, ending in a newline", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ "dist-tags": { rc: "2.1.0-rc.3" } }))) as never;
    const { root, workspace } = track(await makeCliTempWorkspace());
    for (const dir of ["pkgs/akanjs", "dist/pkgs/akanjs"])
      await writeJson(path.join(root, dir, "package.json"), { name: "akanjs", version: "2.1.0-rc.3" });
    spyOn(workspace, "spawn").mockResolvedValue("");

    try {
      await new AkanReleaseRunner().deployAkan(workspace, ["akanjs"], {
        registryUrl: "http://127.0.0.1:4873/",
        confirmPublish: false,
        tag: "rc",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    for (const dir of ["pkgs/akanjs", "dist/pkgs/akanjs"])
      expect(await readFile(path.join(root, dir, "package.json"), "utf8")).toBe(
        `${JSON.stringify({ name: "akanjs", version: "2.1.0-rc.4" }, null, 2)}\n`,
      );
  });

  const createVersionedWorkspace = (version: string, recorder = createCallRecorder(), extra: object = {}) => {
    const files = new Map<string, unknown>();
    for (const dir of ["pkgs", "dist/pkgs"]) {
      files.set(`${dir}/akanjs/package.json`, { name: "akanjs", version });
      files.set(`${dir}/@akanjs/cli/package.json`, { name: "@akanjs/cli", version, dependencies: { akanjs: version } });
    }
    const workspace = createFakeExecutor(
      "workspace",
      {
        workspaceRoot: "/repo",
        readJson: async (filePath: string) => files.get(filePath),
        writeJson: async (filePath: string, content: unknown) => files.set(filePath, content),
        ...extra,
      },
      recorder,
    );
    return { files, workspace, recorder };
  };
  const registryOf = (packages: Record<string, { tags: Record<string, string>; versions?: string[] } | number>) =>
    mock(async (url: string) => {
      const entry = packages[decodeURIComponent(new URL(url).pathname.slice(1))];
      if (entry === undefined) return new Response("{}", { status: 404 });
      if (typeof entry === "number") return new Response("", { status: entry });
      const versions = Object.fromEntries((entry.versions ?? []).map((version) => [version, {}]));
      return new Response(JSON.stringify({ "dist-tags": entry.tags, versions }));
    }) as never;

  test("--prerelease publishes a stable version's next prerelease under that tag, and an unattended run skips npm login", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(
      async () => new Response(JSON.stringify({ "dist-tags": { latest: "3.1.1", rc: "3.1.2-rc.4" } })),
    ) as never;
    const { files, workspace, recorder } = createVersionedWorkspace("3.1.2");

    try {
      await new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs", "@akanjs/cli"], {
        prerelease: "rc",
        confirmPublish: false,
        npmLogin: false,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(files.get("dist/pkgs/@akanjs/cli/package.json")).toMatchObject({
      version: "3.1.2-rc.5",
      dependencies: { akanjs: "3.1.2-rc.5" },
    });
    expect(recorder.calls.filter((call) => call.name === "workspace.spawn").map((call) => call.args)).toEqual(
      ["akanjs", "@akanjs/cli"].map((library) => [
        "npm",
        ["publish", "--tag", "rc"],
        { cwd: path.join("/repo", "dist/pkgs", library), env: process.env, stdio: "inherit" },
      ]),
    );
  });

  test("--prerelease refuses a version npm has already released, before it writes or publishes anything", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(
      async () => new Response(JSON.stringify({ "dist-tags": { latest: "3.1.1", rc: "3.1.2-rc.4" } })),
    ) as never;
    const { files, workspace, recorder } = createVersionedWorkspace("3.1.1");

    try {
      await expect(
        new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs", "@akanjs/cli"], {
          prerelease: "rc",
          confirmPublish: false,
          npmLogin: false,
        }),
      ).rejects.toThrow("akanjs 3.1.1 is already released, so 3.1.1-rc.N would sort below it");
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(files.get("dist/pkgs/akanjs/package.json")).toEqual({ name: "akanjs", version: "3.1.1" });
    expect(recorder.names()).not.toContain("workspace.spawn");
  });

  test("a publish that stopped partway goes on at the next N for every package, dependencies first", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = registryOf({
      akanjs: { tags: { latest: "3.1.1", rc: "3.1.2-rc.4" }, versions: ["3.1.1", "3.1.2-rc.4"] },
      "@akanjs/cli": {
        tags: { latest: "3.1.1", rc: "3.1.2-rc.5" },
        versions: ["3.1.1", "3.1.2-rc.4", "3.1.2-rc.5"],
      },
    });
    const { files, workspace, recorder } = createVersionedWorkspace("3.1.2");

    try {
      await new AkanReleaseRunner().deployAkan(workspace as never, ["@akanjs/cli", "akanjs"], {
        prerelease: "rc",
        confirmPublish: false,
        npmLogin: false,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(files.get("dist/pkgs/@akanjs/cli/package.json")).toMatchObject({
      version: "3.1.2-rc.6",
      dependencies: { akanjs: "3.1.2-rc.6" },
    });
    expect(
      recorder.calls
        .filter((call) => call.name === "workspace.spawn")
        .map((call) => (call.args[2] as { cwd: string }).cwd),
    ).toEqual(["akanjs", "@akanjs/cli"].map((library) => path.join("/repo", "dist/pkgs", library)));
  });

  test("--prerelease refuses a release line npm has already moved past", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = registryOf({
      akanjs: { tags: { latest: "3.2.0", rc: "3.2.1-rc.0" } },
      "@akanjs/cli": { tags: { latest: "3.2.0" } },
    });
    const { workspace, recorder } = createVersionedWorkspace("3.1.2");

    try {
      await expect(
        new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs", "@akanjs/cli"], {
          prerelease: "rc",
          confirmPublish: false,
          npmLogin: false,
        }),
      ).rejects.toThrow("akanjs 3.2.0 is already released, so 3.1.2-rc.N would sort below it");
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(recorder.names()).not.toContain("workspace.spawn");
  });

  test("a registry it cannot read stops the publish before anything is versioned", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = registryOf({ akanjs: 503, "@akanjs/cli": { tags: { latest: "3.1.1" } } });
    const { files, workspace, recorder } = createVersionedWorkspace("3.1.2");

    try {
      await expect(
        new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs", "@akanjs/cli"], {
          prerelease: "rc",
          confirmPublish: false,
          npmLogin: false,
        }),
      ).rejects.toThrow("Failed to fetch akanjs metadata from https://registry.npmjs.org (503)");
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(files.get("dist/pkgs/akanjs/package.json")).toEqual({ name: "akanjs", version: "3.1.2" });
    expect(recorder.names()).not.toContain("workspace.spawn");
  });

  const releaseSha = "0123456789abcdef0123456789abcdef01234567";
  const gitStatus =
    "git status --porcelain -- pkgs/@akanjs/vscode pkgs/@akanjs/language :(exclude)pkgs/@akanjs/language/package.json :(exclude)pkgs/@akanjs/language/CHANGELOG.md pkgs/akanjs/common/akanNames.ts pkgs/akanjs/common/akanGraph.ts pkgs/akanjs/common/capitalize.ts apps/akan/public/icon-512x512.png bun.lock";
  const later =
    "Commit and push the release to main, then run from that commit `gh workflow run vscode-publish.yml --repo akan-team/akanjs --ref main -f sha=$(git rev-parse HEAD)`";
  const releaseTo = async (answers: Record<string, string | Error>) => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = registryOf({
      akanjs: { tags: { latest: "3.1.1" }, versions: ["3.1.1"] },
      "@akanjs/cli": { tags: { latest: "3.1.1" }, versions: ["3.1.1"] },
    });
    const recorder = createCallRecorder();
    const spawn = async (command: string, args: string[], ...rest: unknown[]) => {
      recorder.record("workspace.spawn", command, args, ...rest);
      const answer = answers[`${command} ${args[0]}`] ?? "";
      if (answer instanceof Error) throw answer;
      return answer;
    };
    const { workspace } = createVersionedWorkspace("3.1.2", recorder, { spawn });
    const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
    try {
      await new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs", "@akanjs/cli"], {
        confirmPublish: false,
        npmLogin: false,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    const spawned = recorder.calls
      .filter((call) => call.name === "workspace.spawn" && call.args[0] !== "npm")
      .map((call) => [call.args[0], ...(call.args[1] as string[])].join(" "));
    return { spawned, warnings: warn.mock.calls.map(([message]) => message) };
  };

  test("an npm release asks CI to publish the editor extension from the commit it shipped", async () => {
    const { spawned, warnings } = await releaseTo({ "git rev-parse": `${releaseSha}\n`, "gh api": "ahead\n" });

    expect(spawned).toEqual([
      gitStatus,
      "git rev-parse HEAD",
      `gh api repos/akan-team/akanjs/compare/${releaseSha}...main --jq .status`,
      `gh workflow run vscode-publish.yml --repo akan-team/akanjs --ref main -f sha=${releaseSha}`,
    ]);
    expect(warnings).toEqual([]);
  });

  test("an npm release leaves the editor extension to a later dispatch when its commit is not on main", async () => {
    const { spawned, warnings } = await releaseTo({ "git rev-parse": `${releaseSha}\n`, "gh api": "behind\n" });

    expect(spawned.some((line) => line.startsWith("gh workflow run"))).toBe(false);
    expect(warnings).toEqual([`The editor extension was not released: 012345678 is not on main. ${later}`]);
  });

  test("an npm release only warns about the editor extension when gh cannot reach GitHub", async () => {
    const { spawned, warnings } = await releaseTo({
      "git rev-parse": `${releaseSha}\n`,
      "gh api": new Error("gh: Not Found (HTTP 404)"),
    });

    expect(spawned.some((line) => line.startsWith("gh workflow run"))).toBe(false);
    expect(warnings).toEqual([`The editor extension was not released: gh: Not Found (HTTP 404). ${later}`]);
  });

  test("an npm release does not release the editor extension while what it bundles is uncommitted", async () => {
    const { spawned, warnings } = await releaseTo({ "git status": " M pkgs/@akanjs/vscode/package.json\n" });

    expect(spawned).toEqual([gitStatus]);
    expect(warnings).toEqual([
      `The editor extension was not released: files the extension bundles have uncommitted changes, such as the version \`changeset version\` wrote. ${later}`,
    ]);
  });

  test("--prerelease takes only a lowercase identifier other than latest", async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response("{}"));
    globalThis.fetch = fetchMock as never;
    const { workspace } = createVersionedWorkspace("3.1.2");

    try {
      for (const prerelease of ["latest", "", "RC", "rc.1", "1"])
        await expect(
          new AkanReleaseRunner().deployAkan(workspace as never, ["akanjs"], {
            prerelease,
            confirmPublish: false,
            npmLogin: false,
          }),
        ).rejects.toThrow("--prerelease takes a lowercase identifier other than latest");
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("--pack-to packs the tarballs in publish order with a publish.json, and publishes nothing", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = registryOf({ akanjs: { tags: { latest: "3.1.1", rc: "3.1.2-rc.4" } } });
    const recorder = createCallRecorder();
    const packDir = path.resolve("/repo", "/tmp/packs");
    const { files, workspace } = createVersionedWorkspace("3.1.2", recorder, {
      mkdir: async (dirPath: string) => recorder.record("workspace.mkdir", dirPath),
      spawn: async (command: string, args: string[], options: { cwd: string }) => {
        recorder.record("workspace.spawn", command, args, options);
        const library = path.relative("/repo/dist/pkgs", options.cwd);
        return JSON.stringify([{ filename: `${library.replace("@", "").replace(/[\\/]/g, "-")}-3.1.2-rc.5.tgz` }]);
      },
    });

    try {
      await new AkanReleaseRunner().deployAkan(workspace as never, ["@akanjs/cli", "akanjs"], {
        prerelease: "rc",
        packTo: "/tmp/packs",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(files.get(path.join(packDir, "publish.json"))).toEqual({
      version: "3.1.2-rc.5",
      tag: "rc",
      tarballs: ["akanjs-3.1.2-rc.5.tgz", "akanjs-cli-3.1.2-rc.5.tgz"],
    });
    expect(recorder.calls.map((call) => [call.name, ...call.args.slice(0, 2)])).toEqual([
      ["workspace.mkdir", packDir],
      ["workspace.spawn", "npm", ["pack", "--json", "--pack-destination", packDir]],
      ["workspace.spawn", "npm", ["pack", "--json", "--pack-destination", packDir]],
    ]);
  });

  const createEnvWorkspace = (
    root: string,
    recorder = createCallRecorder(),
    {
      execs = [["demo"], [], []],
      envFiles = (dirPath: string) =>
        dirPath === "apps/demo/env"
          ? ["env.client.local.ts", "env.server.local.ts", "env.client.type.ts", "env.client.example.ts"]
          : [],
    }: { execs?: string[][]; envFiles?: (dirPath: string) => string[] } = {},
  ) =>
    createFakeExecutor(
      "workspace",
      {
        workspaceRoot: root,
        getExecs: async () => execs,
        readdir: async (dirPath: string) => envFiles(dirPath),
        mkdir: async (...args: unknown[]) => recorder.record("workspace.mkdir", ...args),
        remove: async (...args: unknown[]) => recorder.record("workspace.remove", ...args),
        exists: async (filePath: string) => existsSync(path.join(root, filePath)),
        readFile: async (filePath: string) => readFile(path.join(root, filePath), "utf8"),
        writeFile: async (filePath: string, content: string) => {
          recorder.record("workspace.writeFile", filePath);
          await writeText(path.join(root, filePath), content);
        },
      },
      recorder,
    );

  test("archives one subspace's slice while the managed .gitignore block still names every app", async () => {
    const root = await makeTempRoot();
    await writeText(`${root}/apps/demo/secrets/token.json`, "{}");
    await writeText(`${root}/apps/other/secrets/other.json`, "{}");
    stubAppConfigs({ demo: ["secrets/**/*"], other: ["secrets/**/*"] });
    const recorder = createCallRecorder();
    const workspace = createEnvWorkspace(root, recorder, {
      execs: [["demo", "other"], ["kit", "unused"], []],
      envFiles: (dirPath) =>
        ["apps/demo/env", "apps/other/env", "libs/kit/env", "libs/unused/env"].includes(dirPath)
          ? ["env.server.local.ts"]
          : [],
    });

    const result = await new CloudRunner().gatherEnvFiles(workspace as never, {
      scope: { apps: ["demo"], libs: ["kit"] },
      archivePath: "local/env.acme.tar",
    });

    const expectedFiles = [
      "apps/demo/env/env.server.local.ts",
      "apps/demo/secrets/token.json",
      "libs/kit/env/env.server.local.ts",
    ];
    expect(result).toEqual({ files: expectedFiles, path: "local/env.acme.tar" });
    const tarCall = recorder.calls.find((call) => call.name === "workspace.spawn");
    expect(tarCall?.args).toEqual([tarCommand(), ["-cf", "local/env.acme.tar", ...expectedFiles], { cwd: root }]);
    const gitignore = await readFile(path.join(root, ".gitignore"), "utf8");
    expect(gitignore).toContain("apps/demo/secrets/**/*");
    expect(gitignore).toContain("apps/other/secrets/**/*");
  });

  test("archives custom secret files resolved from app config globs alongside default env files", async () => {
    const root = await makeTempRoot();
    await writeText(`${root}/apps/demo/secrets/token.json`, "{}");
    await writeText(`${root}/apps/demo/secrets/nested/key.pem`, "key");
    // A duplicate glob and a glob overlapping the first ensure results are deduped.
    stubAppConfigs({ demo: ["secrets/**/*", "secrets/token.json"] });
    const recorder = createCallRecorder();
    const workspace = createEnvWorkspace(root, recorder);

    const result = await new CloudRunner().gatherEnvFiles(workspace as never);

    const expectedFiles = [
      "apps/demo/env/env.client.local.ts",
      "apps/demo/env/env.server.local.ts",
      "apps/demo/secrets/nested/key.pem",
      "apps/demo/secrets/token.json",
    ];
    expect(result).toEqual({ files: expectedFiles, path: "local/env.tar" });
    const tarCall = recorder.calls.find((call) => call.name === "workspace.spawn");
    expect(tarCall?.args).toEqual([tarCommand(), ["-cf", "local/env.tar", ...expectedFiles], { cwd: root }]);
    // Secret globs are synced (not the resolved files) so newly added secrets stay ignored.
    const gitignore = await readFile(path.join(root, ".gitignore"), "utf8");
    expect(gitignore).toContain("# akan:secrets (managed by akan.config.ts — do not edit)");
    expect(gitignore).toContain("apps/demo/secrets/**/*");
    expect(gitignore).toContain("apps/demo/secrets/token.json");
    expect(gitignore).toContain("# akan:secrets:end");
  });

  test("syncs secret globs into an existing .gitignore without clobbering user entries", async () => {
    const root = await makeTempRoot();
    await writeText(`${root}/.gitignore`, "node_modules\ndist\n");
    await writeText(`${root}/apps/demo/secrets/token.json`, "{}");
    stubAppConfigs({ demo: ["secrets/**/*"] });
    const workspace = createEnvWorkspace(root);

    await new CloudRunner().gatherEnvFiles(workspace as never);

    const gitignore = await readFile(path.join(root, ".gitignore"), "utf8");
    expect(gitignore).toBe(
      "node_modules\ndist\n\n# akan:secrets (managed by akan.config.ts — do not edit)\napps/demo/secrets/**/*\n# akan:secrets:end\n",
    );
  });

  test("re-running upload-env leaves the managed .gitignore block unchanged (idempotent)", async () => {
    const root = await makeTempRoot();
    await writeText(`${root}/.gitignore`, "node_modules\n");
    await writeText(`${root}/apps/demo/secrets/token.json`, "{}");
    stubAppConfigs({ demo: ["secrets/**/*"] });

    const first = createCallRecorder();
    await new CloudRunner().gatherEnvFiles(createEnvWorkspace(root, first) as never);
    const afterFirst = await readFile(path.join(root, ".gitignore"), "utf8");

    const second = createCallRecorder();
    await new CloudRunner().gatherEnvFiles(createEnvWorkspace(root, second) as never);
    const afterSecond = await readFile(path.join(root, ".gitignore"), "utf8");

    expect(afterSecond).toBe(afterFirst);
    expect(first.names()).toContain("workspace.writeFile");
    expect(second.names()).not.toContain("workspace.writeFile");
  });

  test("removes the managed .gitignore block when no secrets are configured", async () => {
    const root = await makeTempRoot();
    await writeText(
      `${root}/.gitignore`,
      "node_modules\n\n# akan:secrets (managed by akan.config.ts — do not edit)\napps/demo/secrets/**/*\n# akan:secrets:end\n",
    );
    stubAppConfigs({ demo: [] });
    const workspace = createEnvWorkspace(root);

    await new CloudRunner().gatherEnvFiles(workspace as never);

    const gitignore = await readFile(path.join(root, ".gitignore"), "utf8");
    expect(gitignore).toBe("node_modules\n");
  });

  test("archives only default env files when no secrets are configured", async () => {
    const root = await makeTempRoot();
    stubAppConfigs({ demo: [] });
    const recorder = createCallRecorder();
    const workspace = createEnvWorkspace(root, recorder);

    const result = await new CloudRunner().gatherEnvFiles(workspace as never);

    expect(result.files).toEqual(["apps/demo/env/env.client.local.ts", "apps/demo/env/env.server.local.ts"]);
  });

  test("ignores secret globs that match no files", async () => {
    const root = await makeTempRoot();
    await writeText(`${root}/apps/demo/package.json`, "{}");
    stubAppConfigs({ demo: ["secrets/**/*"] });
    const recorder = createCallRecorder();
    const workspace = createEnvWorkspace(root, recorder);

    const result = await new CloudRunner().gatherEnvFiles(workspace as never);

    expect(result.files).toEqual(["apps/demo/env/env.client.local.ts", "apps/demo/env/env.server.local.ts"]);
  });

  test("downloads only env files and declared secrets out of an env archive", async () => {
    const root = await makeTempRoot();
    const source = mkdtempSync(path.join(os.tmpdir(), "akan-env-archive-"));
    try {
      const members = {
        "apps/demo/env/env.server.local.ts": "export const env = {};\n",
        "apps/demo/secrets/token.json": "{}",
        "libs/kit/env/env.client.local.ts": "export const env = {};\n",
        "apps/demo/akan.config.ts": "export default {};\n",
        "apps/demo/env/env.server.type.ts": "export {};\n",
        "package.json": "{}",
        ".claude/settings.json": "{}",
      };
      for (const [member, content] of Object.entries(members)) await writeText(path.join(source, member), content);
      symlinkSync(path.join(source, "package.json"), path.join(source, "apps/demo/env/env.server.debug.ts"));
      await writeText(`${root}/local/env.download.tar`, "");
      const archive = Bun.spawnSync(
        [
          tarCommand(),
          "-cf",
          `${root}/local/env.download.tar`,
          ...Object.keys(members),
          "apps/demo/env/env.server.debug.ts",
        ],
        { cwd: source },
      );
      expect(archive.exitCode).toBe(0);
      stubAppConfigs({ demo: ["secrets/**/*"] });
      const workspace = createFakeExecutor("workspace", {
        workspaceRoot: root,
        getExecs: async () => [["demo"], ["kit"], []],
        mkdir: async (dirPath: string) => void mkdirSync(path.join(root, dirPath), { recursive: true }),
        remove: async (filePath: string) => rmSync(filePath, { force: true }),
        spawn: async (command: string, args: string[], options: { cwd: string }) => {
          const proc = Bun.spawnSync([command, ...args], { cwd: options.cwd });
          if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
          return proc.stdout.toString();
        },
      });
      const cloudApi = { downloadEnv: async () => `${root}/local/env.download.tar` };

      await new CloudRunner().downloadEnv(cloudApi as never, workspace as never, "workspace-1");

      const landed = (member: string) => existsSync(path.join(root, member));
      expect(
        ["apps/demo/env/env.server.local.ts", "apps/demo/secrets/token.json", "libs/kit/env/env.client.local.ts"].every(
          landed,
        ),
      ).toBe(true);
      for (const member of [
        "apps/demo/akan.config.ts",
        "apps/demo/env/env.server.type.ts",
        "apps/demo/env/env.server.debug.ts",
        "package.json",
        ".claude/settings.json",
      ])
        expect(landed(member)).toBe(false);
      expect(readdirSync(path.join(root, "local"))).toEqual([]);
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  });

  test("throws when no env files and no secret matches exist", async () => {
    const root = await makeTempRoot();
    await writeText(`${root}/apps/demo/package.json`, "{}");
    stubAppConfigs({ demo: ["secrets/**/*"] });
    const recorder = createCallRecorder();
    const workspace = createEnvWorkspace(root, recorder, { envFiles: () => [] });

    await expect(new CloudRunner().gatherEnvFiles(workspace as never)).rejects.toThrow(
      "No environment files found to archive",
    );
  });

  test("a 403 on an env download names everyone the owner can allow, not the owner alone", async () => {
    const api = {
      downloadEnv: async () => {
        throw httpError(403, "denied");
      },
    } as unknown as CloudApi;
    const workspace = { mkdir: async () => undefined };
    await expect(new CloudRunner().downloadEnv(api, workspace as never, "project-1")).rejects.toThrow(
      "The project refused: only the repository owner, or an owner or operator they allowed on the project's settings page, can download its env archive; sign in as one of them with `akan login`.",
    );
  });
});

describe("pipeline secrets", () => {
  const fakeApi = () => {
    const recorder = createCallRecorder();
    const api = {
      uploadSecret: async (devProjectId: string, secret: { scope: string; name: string; value: string }) => {
        recorder.record("uploadSecret", devProjectId, secret);
        return { name: secret.name, scope: secret.scope, updatedAt: "2026-10-10T00:00:00.000Z" };
      },
      listSecrets: async () => [
        { name: "NPM_TOKEN", scope: "*", updatedAt: "2026-10-09", updatedBy: "kim" },
        { name: "DISCORD_WEBHOOK", scope: "main", updatedAt: "2026-10-10", updatedBy: "lee" },
        { name: "DISCORD_WEBHOOK", scope: "develop", updatedAt: "2026-10-10", updatedBy: "lee" },
      ],
      removeSecret: async (devProjectId: string, secret: { scope: string; name: string }) => {
        recorder.record("removeSecret", devProjectId, secret);
        return true;
      },
    };
    return { api: api as unknown as CloudApi, recorder };
  };

  test("no command takes the value as an argument or option", () => {
    for (const key of ["uploadSecret", "listSecrets", "removeSecret"]) {
      const [args, options] = getArgMetas(CloudCommand, key);
      const names = [...args, ...options].map((meta) => ("name" in meta ? meta.name : ""));
      expect(names).not.toContain("value");
    }
  });

  test("uploads to the branch scope or every branch, and refuses a reserved or malformed name first", async () => {
    const { api, recorder } = fakeApi();
    const log = spyOn(console, "log").mockImplementation(() => {});
    await new CloudRunner().uploadSecret(api, "project-1", { name: "NPM_TOKEN", branch: null, value: "t" });
    await new CloudRunner().uploadSecret(api, "project-1", { name: "NPM_TOKEN", branch: "main", value: "t" });
    await expect(
      new CloudRunner().uploadSecret(api, "project-1", { name: "AKAN_CI_BRANCH", branch: null, value: "t" }),
    ).rejects.toThrow("reserved for the executor");
    await expect(new CloudRunner().removeSecret(api, "project-1", { name: "lower", branch: null })).rejects.toThrow(
      "not a secret name",
    );
    const pasted = await new CloudRunner()
      .uploadSecret(api, "project-1", { name: "npm_live_value", branch: null, value: "t" })
      .catch((error: Error) => error.message);
    expect(pasted).toStartWith("The name is not a secret name");
    expect(pasted).not.toContain("npm_live_value");
    log.mockRestore();
    expect(recorder.calls).toEqual([
      { name: "uploadSecret", args: ["project-1", { scope: "*", name: "NPM_TOKEN", value: "t" }] },
      { name: "uploadSecret", args: ["project-1", { scope: "main", name: "NPM_TOKEN", value: "t" }] },
    ]);
  });

  test("lists names and scopes only, a branch narrowing to its own and the every-branch ones", () => {
    const rows = PipelineSecrets.format([
      { name: "NPM_TOKEN", scope: "*", updatedAt: "2026-10-09", updatedBy: "kim" },
      { name: "DISCORD_WEBHOOK", scope: "main", updatedAt: "2026-10-10", updatedBy: "lee" },
    ]).split("\n");
    expect(rows).toEqual([
      "NAME             SCOPE         UPDATED     BY",
      "DISCORD_WEBHOOK  main          2026-10-10  lee",
      "NPM_TOKEN        every branch  2026-10-09  kim",
    ]);
    expect(PipelineSecrets.format([])).toBe("No pipeline secrets.");
  });

  test("a secret whose last writer is gone lists with a dash instead of failing the listing", () => {
    expect(
      PipelineSecrets.format([{ name: "NPM_TOKEN", scope: "main", updatedAt: "2026-10-09", updatedBy: null }]).split(
        "\n",
      ),
    ).toEqual(["NAME       SCOPE  UPDATED     BY", "NPM_TOKEN  main   2026-10-09  -"]);
  });

  test("upload-secret and remove-secret refuse a bad name or branch before reading a value or signing in", async () => {
    const script = CommandContainer.get(CloudScript);
    const recorder = createCallRecorder();
    script.cloudRunner.projectOf = async (...args) => recorder.record<string>("projectOf", ...args);
    script.cloudRunner.readSecretValue = async (...args) => recorder.record<string>("readSecretValue", ...args);
    script.cloudRunner.login = async (...args) => recorder.record<boolean>("login", ...args);
    const workspace = createFakeExecutor("workspace") as never;
    const upload = { branch: null, file: null, subspace: null };

    await expect(script.uploadSecret(workspace, { ...upload, name: "lower" })).rejects.toThrow("not a secret name");
    await expect(script.uploadSecret(workspace, { ...upload, name: "NPM_TOKEN", branch: "feature" })).rejects.toThrow(
      "not a deployed branch",
    );
    await expect(script.removeSecret(workspace, { name: "lower", branch: null, subspace: null })).rejects.toThrow(
      "not a secret name",
    );
    await expect(script.listSecrets(workspace, { branch: "release", subspace: null })).rejects.toThrow(
      "not a deployed branch",
    );
    expect(recorder.calls).toEqual([]);
  });

  test("a file value loses one trailing newline, and an empty or oversized value is refused", async () => {
    const root = await makeTempRoot();
    const file = path.join(root, "token.txt");
    await writeText(file, "line one\nline two\n");
    expect(await new CloudRunner().readSecretValue("TOKEN", file)).toBe("line one\nline two");
    await writeText(file, "\n");
    await expect(new CloudRunner().readSecretValue("TOKEN", file)).rejects.toThrow("is empty");
    await writeText(file, "x".repeat(64 * 1024 + 1));
    await expect(new CloudRunner().readSecretValue("TOKEN", file)).rejects.toThrow("over 65536");
  });

  test("a value read from a piped stdin is announced on stderr first, without the value", async () => {
    const ownIsTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", { value: undefined, configurable: true });
    spyOn(Bun.stdin, "text").mockResolvedValue("s3cret-value\n");
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await new CloudRunner().readSecretValue("NPM_TOKEN", null)).toBe("s3cret-value");
      expect(stderr.mock.calls).toEqual([
        ["Reading the value of NPM_TOKEN from stdin until it closes (or pass --file <path>).\n"],
      ]);
    } finally {
      stderr.mockRestore();
      if (ownIsTTY) Object.defineProperty(process.stdin, "isTTY", ownIsTTY);
      else Reflect.deleteProperty(process.stdin, "isTTY");
    }
  });

  test("a subspace's secrets go to the project its workspaceId names", async () => {
    const root = await makeTempRoot();
    await writeText(
      path.join(root, "akan.config.ts"),
      'export default { subspace: { subspaces: [{ name: "acme", repo: "a.git", apps: ["web"], workspaceId: "acme-project" }, { name: "bare", repo: "b.git", apps: ["api"] }] } };\n',
    );
    const { WorkspaceExecutor } = await import("@akanjs/devkit/executors");
    const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
    expect(await new CloudRunner().projectOf(workspace as never, "acme")).toBe("acme-project");
    await expect(new CloudRunner().projectOf(workspace as never, "bare")).rejects.toThrow("declares no workspaceId");
    expect(await new CloudRunner().projectOf(workspace as never, "acme", "web")).toBe("acme-project");
    await expect(new CloudRunner().projectOf(workspace as never, "acme", "api")).rejects.toThrow(
      'Subspace "acme" declares no app api in subspace in the workspace root akan.config.ts; it serves web.',
    );
  });

  test("each refusal status reads as what to do about it", async () => {
    const failing = (error: Error) =>
      ({
        uploadSecret: async () => {
          throw error;
        },
      }) as unknown as CloudApi;
    const upload = (api: CloudApi) =>
      new CloudRunner().uploadSecret(api, "project-1", { name: "NPM_TOKEN", branch: null, value: "t" });
    await expect(upload(failing(httpError(401, "no token")))).rejects.toThrow("run `akan login`");
    await expect(
      upload(failing(httpError(400, '{"error":"pipelineSecret.error.tooMany","statusCode":400}'))),
    ).rejects.toThrow("The project refused the request: pipelineSecret.error.tooMany.");
    await expect(
      upload(
        failing(httpError(400, JSON.stringify({ details: "x".repeat(400), error: "pipelineSecret.error.tooMany" }))),
      ),
    ).rejects.toThrow("The project refused the request: pipelineSecret.error.tooMany.");
    await expect(
      upload(failing(httpError(503, '{"error":"pipelineSecret.error.unconfigured","statusCode":503}'))),
    ).rejects.toThrow("The server is not configured for pipeline secrets yet: pipelineSecret.error.unconfigured.");
    await expect(upload(failing(new Error("socket hang up")))).rejects.toThrow("socket hang up");
  });

  test("only the server's own 503 reads as no pipeline secrets; a proxy's or a restarting gateway's keeps its cause", async () => {
    const answering = (body: string) =>
      new CloudRunner().uploadSecret(
        {
          uploadSecret: async () => {
            throw httpError(503, body);
          },
        } as unknown as CloudApi,
        "project-1",
        { name: "NPM_TOKEN", branch: null, value: "t" },
      );
    for (const body of [
      "<html><title>503 Service Temporarily Unavailable</title></html>",
      "No healthy federation child is ready",
      '{"error":"base.error.serverUnavailable","statusCode":503,"data":{"status":503}}',
      "{}",
    ]) {
      await expect(answering(body)).rejects.toThrow(`503 Service Unavailable from /uploadSecret/project-1: ${body}`);
    }
  });

  test("a secret's branch is one the server deploys", async () => {
    const { api } = fakeApi();
    await expect(
      new CloudRunner().uploadSecret(api, "project-1", { name: "NPM_TOKEN", branch: "feature-x", value: "t" }),
    ).rejects.toThrow("--branch feature-x is not a deployed branch: debug, develop, main.");
    await expect(new CloudRunner().listSecrets(api, "project-1", "release")).rejects.toThrow("not a deployed branch");
  });

  test("a 403 from the project's guard says who may make the call", async () => {
    const api = {
      uploadSecret: async () => {
        throw httpError(403, "denied");
      },
    } as unknown as CloudApi;
    await expect(
      new CloudRunner().uploadSecret(api, "project-1", { name: "NPM_TOKEN", branch: null, value: "t" }),
    ).rejects.toThrow("The project refused: a secret is written by a project member signed in with `akan login`.");
  });
});

describe("OTA uploads", () => {
  test("push-update sends the files the pack lists as one tgz with the target's channel, and leaves no archive behind", async () => {
    const out = mkdtempSync(path.join(os.tmpdir(), "akan-pack-test-"));
    mkdirSync(path.join(out, "files"));
    writeFileSync(path.join(out, "files", "a".repeat(64)), "<html></html>");
    writeFileSync(path.join(out, "files", "b".repeat(64)), "an earlier pack's file");
    writeFileSync(path.join(out, "notes.txt"), "not part of the pack");
    const listed = { path: "index.html", sha256: "a".repeat(64), size: 13 };
    writeFileSync(
      path.join(out, "manifest.template.json"),
      JSON.stringify({ files: [listed, { ...listed, path: "a" }] }),
    );
    for (const name of ["bundle.json", "pack.json"]) writeFileSync(path.join(out, name), "{}");
    const pack = {
      schema: 1 as const,
      app: "lu",
      target: "default",
      platform: "android" as const,
      env: "main" as const,
      channel: "main",
      appId: "com.lu",
      appVersion: "1.0.0",
      nativeApi: "0123456789abcdef",
      webHash: "f".repeat(64),
      files: 1,
      size: 13,
      out,
    };
    const stored: Uint8Array[] = [];
    const storage = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        stored.push(new Uint8Array(await request.arrayBuffer()));
        return new Response(null);
      },
    });
    const announced: Record<string, unknown>[] = [];
    const tmpdir = process.env.TMPDIR;
    const scratch = mkdtempSync(path.join(os.tmpdir(), "akan-tmpdir-test-"));
    process.env.TMPDIR = scratch;
    const apiAnswering = (release: Record<string, unknown>) =>
      ({
        requestUpdateUpload: async (devProjectId: string, upload: Record<string, unknown>) => {
          announced.push({ devProjectId, ...upload });
          return {
            uploadId: "upload-1",
            uploadUrl: `http://127.0.0.1:${storage.port}/upload-1`,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            contentType: "application/gzip",
          };
        },
        commitUpdateUpload: async () => release,
      }) as unknown as CloudApi;

    try {
      const published = { id: "release-1", status: "published", problems: [] };
      const release = await new CloudRunner().pushUpdate(apiAnswering(published), "project-1", pack, {
        channel: null,
        notes: "fix",
      });

      expect(release).toEqual(published);
      expect(announced[0]).toMatchObject({
        devProjectId: "project-1",
        appName: "lu",
        target: "default",
        platform: "android",
        channel: "main",
        notes: "fix",
      });
      const copy = path.join(out, "..", `${path.basename(out)}-sent.tgz`);
      await Bun.write(copy, stored[0] ?? new Uint8Array());
      const entries = Bun.spawnSync([tarCommand(), "-tzf", copy]).stdout.toString().split(/\r?\n/).filter(Boolean);
      expect(entries.sort()).toEqual([
        "./bundle.json",
        `./files/${"a".repeat(64)}`,
        "./manifest.template.json",
        "./pack.json",
      ]);
      expect(announced[0]?.size).toBe(stored[0]?.byteLength);
      expect(readdirSync(scratch)).toEqual([]);

      const rejected = { id: "release-2", status: "rejected", problems: ["deepLinks differ from the app's"] };
      const refusal = await new CloudRunner()
        .pushUpdate(apiAnswering(rejected), "project-1", pack, { channel: "pilot", notes: null })
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(ExitCodeError);
      expect(refusal).toMatchObject({
        exitCode: 2,
        message:
          "The project rejected lu default android on channel pilot: release release-2:\n  - deepLinks differ from the app's",
      });
      expect(announced[1]).toMatchObject({ channel: "pilot", notes: null });

      const refused = {
        requestUpdateUpload: async () => {
          throw new CloudHttpError(401, "Unauthorized", "/requestUpdateUpload/project-1", "{}");
        },
      } as unknown as CloudApi;
      await expect(
        new CloudRunner().pushUpdate(refused, "project-1", pack, { channel: "pilot", notes: null }),
      ).rejects.toThrow("run `akan login`");

      writeFileSync(
        path.join(out, "manifest.template.json"),
        JSON.stringify({ files: [{ ...listed, sha256: "../pack.json" }] }),
      );
      await expect(
        new CloudRunner().pushUpdate(apiAnswering(published), "project-1", pack, { channel: null, notes: null }),
      ).rejects.toThrow("not 64 hex digits");

      writeFileSync(
        path.join(out, "manifest.template.json"),
        JSON.stringify({ files: [{ ...listed, sha256: "c".repeat(64) }] }),
      );
      const asked = announced.length;
      await expect(
        new CloudRunner().pushUpdate(apiAnswering(published), "project-1", pack, { channel: null, notes: null }),
      ).rejects.toThrow(`tar of ${out} failed`);
      expect(announced).toHaveLength(asked);
      expect(readdirSync(scratch)).toEqual([]);
    } finally {
      storage.stop(true);
      if (tmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = tmpdir;
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

const packFixture = async (out: string, fields: Partial<NativeUpdatePack> = {}): Promise<NativeUpdatePack> => {
  const hash = "a".repeat(64);
  await writeText(path.join(out, "files", hash), "<html></html>");
  await writeJson(path.join(out, "manifest.template.json"), {
    files: [{ path: "index.html", sha256: hash, size: 13 }],
  });
  await writeJson(path.join(out, "bundle.json"), { schema: 1, web: { hash: "f".repeat(64) } });
  const pack: NativeUpdatePack = {
    schema: 1,
    app: "lu",
    target: "default",
    platform: "android",
    env: "main",
    channel: "main",
    appId: "com.lu",
    appVersion: "1.0.0",
    nativeApi: "0123456789abcdef",
    webHash: "f".repeat(64),
    files: 1,
    size: 13,
    out,
    ...fields,
  };
  await writeJson(path.join(out, "pack.json"), pack);
  return pack;
};

const appOf = (
  root: string,
  {
    name = "lu",
    targets = { default: {} },
    basePaths = [],
  }: { name?: string; targets?: object; basePaths?: string[] } = {},
) =>
  ({
    name,
    cwdPath: path.join(root, "apps", name),
    workspace: { workspaceRoot: root },
    getConfig: async () => ({ native: { targets }, basePaths: new Set(basePaths) }),
  }) as never;

describe("push-update --pack", () => {
  const none = { platform: null, target: null, env: null, allowLocalRelease: false };

  test("takes the platform, target and env from pack.json, and refuses a flag given beside it that disagrees", async () => {
    const root = await makeTempRoot();
    const { out } = await packFixture(path.join(root, "pack"));
    const app = appOf(root, { targets: { default: {}, kiosk: {} } });
    const runner = new CloudRunner();

    expect(await runner.readPack(app, out, none)).toMatchObject({
      platform: "android",
      target: "default",
      env: "main",
    });
    expect(
      await runner.readPack(app, out, {
        platform: "android",
        target: "default",
        env: "main",
        allowLocalRelease: false,
      }),
    ).toMatchObject({ target: "default" });
    await expect(runner.readPack(app, out, { ...none, platform: "ios" })).rejects.toThrow(
      `The pack in ${out} is lu default android --env main, not ios.`,
    );
    await expect(runner.readPack(app, out, { ...none, env: "debug" })).rejects.toThrow("not --env debug.");
    await expect(runner.readPack(app, out, { ...none, target: "kiosk" })).rejects.toThrow(
      "not --target kiosk (kiosk).",
    );
    await expect(runner.readPack(app, out, { ...none, target: "all" })).rejects.toThrow(
      "not --target all (default, kiosk).",
    );
    await expect(runner.readPack(appOf(root, { name: "globex" }), out, none)).rejects.toThrow("not globex's.");
  });

  test("compares --target with the target it resolves to, so a basePath or `all` naming the pack's target passes", async () => {
    const root = await makeTempRoot();
    const runner = new CloudRunner();
    const admin = await packFixture(path.join(root, "admin"), { target: "adminApp" });
    const app = appOf(root, { targets: { default: {}, adminApp: { basePath: "admin" } }, basePaths: ["admin"] });
    expect(await runner.readPack(app, admin.out, { ...none, target: "admin" })).toMatchObject({ target: "adminApp" });

    const single = await packFixture(path.join(root, "single"));
    expect(await runner.readPack(appOf(root), single.out, { ...none, target: "all" })).toMatchObject({
      target: "default",
    });
  });

  test("a pack built with --env local is refused unless --allow-local-release is given", async () => {
    const root = await makeTempRoot();
    const { out } = await packFixture(path.join(root, "pack"), { env: "local", channel: "local" });
    await expect(new CloudRunner().readPack(appOf(root), out, none)).rejects.toThrow(
      "and a local pack is blocked. Pass --allow-local-release only for explicit local release testing.",
    );
    await expect(new CloudRunner().readPack(appOf(root), out, { ...none, env: "main" })).rejects.toThrow(
      "not --env main.",
    );
    expect(await new CloudRunner().readPack(appOf(root), out, { ...none, allowLocalRelease: true })).toMatchObject({
      env: "local",
    });
  });
});

describe("push-update", () => {
  const options = {
    platform: null,
    target: null,
    env: null,
    channel: null,
    notes: null,
    subspace: null,
    write: false,
    allowLocalRelease: false,
    pack: null,
  };
  const stubPush = (pack: NativeUpdatePack) => {
    const script = CommandContainer.get(CloudScript);
    const recorder = createCallRecorder();
    script.cloudRunner.projectOf = async (...args) => {
      recorder.record("projectOf", ...args);
      return "project-1";
    };
    script.updateScript.packUpdate = async (...args) => {
      recorder.record("packUpdate", ...args);
      return pack;
    };
    script.cloudRunner.login = async () => true;
    script.cloudRunner.pushUpdate = async (...args) => {
      recorder.record("pushUpdate", ...args);
      return { id: "release-1" };
    };
    spyOn(GlobalConfig, "hostFor").mockResolvedValue("https://cloud.test");
    spyOn(CloudApi, "fromHost").mockResolvedValue({} as never);
    return { script, recorder };
  };

  test("packs for the target --target resolves to, without comparing the raw flag with the target's name", async () => {
    const root = await makeTempRoot();
    const pack = await packFixture(path.join(root, "pack"), { target: "adminApp" });
    const { script, recorder } = stubPush(pack);

    await script.pushUpdate(createFakeExecutor("workspace") as never, appOf(root), {
      ...options,
      platform: "android",
      target: "admin",
    });

    expect(recorder.names()).toEqual(["projectOf", "packUpdate", "pushUpdate"]);
    expect(recorder.calls[0]?.args.slice(1)).toEqual([null, "lu"]);
    expect(recorder.calls[1]?.args.slice(1)).toEqual([
      "android",
      { target: "admin", env: "main", write: false, allowLocalRelease: false },
    ]);
    expect(recorder.calls[2]?.args[2]).toBe(pack);
  });

  test("uploads a --pack folder given no other flag, the way a CI step runs it", async () => {
    const root = await makeTempRoot();
    const pack = await packFixture(path.join(root, "pack"));
    const { script, recorder } = stubPush(pack);

    await script.pushUpdate(createFakeExecutor("workspace") as never, appOf(root), { ...options, pack: pack.out });

    expect(recorder.names()).toEqual(["projectOf", "pushUpdate"]);
    expect(recorder.calls[1]?.args[2]).toMatchObject({ app: "lu", target: "default", platform: "android" });
  });

  test("a --pack folder its --against check refused exits 2 without uploading", async () => {
    const root = await makeTempRoot();
    const compat = { against: "store/bundle.json", compatible: false, problems: ["deepLinks differ"] };
    const pack = await packFixture(path.join(root, "pack"), { compat });
    const { script, recorder } = stubPush(pack);

    const refusal = await script
      .pushUpdate(createFakeExecutor("workspace") as never, appOf(root), { ...options, pack: pack.out })
      .catch((error: unknown) => error);

    expect(refusal).toMatchObject({
      exitCode: 2,
      message: `The pack in ${pack.out} needs a new store build; it differs from the one store/bundle.json came from:\n- deepLinks differ`,
    });
    expect(recorder.names()).toEqual(["projectOf"]);
  });

  test("without --pack, a missing --platform is named instead of asked for", async () => {
    const root = await makeTempRoot();
    const { script, recorder } = stubPush(await packFixture(path.join(root, "pack")));
    await expect(script.pushUpdate(createFakeExecutor("workspace") as never, appOf(root), options)).rejects.toThrow(
      "push-update needs --platform ios or android to pack, or --pack <dir>",
    );
    expect(recorder.names()).toEqual(["projectOf"]);
  });
});

const desktopFixture = async (updatesDir: string) => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const dir = path.join(updatesDir, "macos-arm64");
  const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
  const tarSha = sha256("tar");
  await writeText(path.join(dir, "app", `${tarSha}.tar.gz`), "gzip tar");
  await writeText(path.join(dir, "app", `${sha256("old tar")}.tar.gz`), "an earlier release");
  const manifest = {
    schema: 2,
    kind: "app",
    app: "com.lu",
    platform: "macos",
    channel: "main",
    sequence: 1_761_700_000,
    bundle: "1.0.0-1761700000",
    runtimeVersion: "0.12.0",
    version: "1.0.0",
    build: 1_761_699_000,
    arch: "arm64",
    files: [{ path: "Lu.app", sha256: tarSha, size: 3 }],
    archive: { sha256: tarSha, url: `app/${tarSha}.tar.gz`, size: 8, gzSha256: sha256("gzip tar") },
    patches: [],
    server: false,
    target: "default",
  };
  const bytes = `${JSON.stringify(manifest, null, 2)}\n`;
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
  await writeText(
    path.join(dir, "main", "app.json"),
    JSON.stringify({
      manifest: Buffer.from(bytes).toString("base64"),
      keyId: nativeApi.keyIdOf(raw),
      signature: sign(null, Buffer.from(bytes), privateKey).toString("base64"),
    }),
  );
  return await DesktopRelease.read(updatesDir, {
    platform: "macos",
    arch: "arm64",
    channel: "main",
    appId: "com.lu",
    target: "default",
    publicKeys: [raw],
    api: nativeApi,
  });
};

describe("push-update of a desktop release", () => {
  const options = {
    platform: "desktop" as const,
    target: null,
    env: null,
    channel: null,
    notes: null,
    subspace: null,
    write: false,
    allowLocalRelease: false,
    pack: null,
  };
  const stubRelease = () => {
    const script = CommandContainer.get(CloudScript);
    const recorder = createCallRecorder();
    script.cloudRunner.projectOf = async (...args) => {
      recorder.record("projectOf", ...args);
      return "project-1";
    };
    script.cloudRunner.readRelease = async (...args) => {
      recorder.record("readRelease", ...args);
      return { release: {} as DesktopRelease, url: "https://updates.test/lu", signer: null, target: "default" };
    };
    script.cloudRunner.login = async () => true;
    script.cloudRunner.pushRelease = async (...args) => {
      recorder.record("pushRelease", ...args);
      return { id: "release-1" };
    };
    spyOn(GlobalConfig, "hostFor").mockResolvedValue("https://cloud.test");
    spyOn(CloudApi, "fromHost").mockResolvedValue({} as never);
    return { script, recorder };
  };

  test("--platform desktop reads this computer's OS and CPU release, then uploads it with the notes", async () => {
    const root = await makeTempRoot();
    const { script, recorder } = stubRelease();

    await script.pushUpdate(createFakeExecutor("workspace") as never, appOf(root), { ...options, notes: "fix" });

    expect(recorder.names()).toEqual(["projectOf", "readRelease", "pushRelease"]);
    expect(recorder.calls[1]?.args.slice(1)).toEqual([
      { platform: NativeApp.desktopPlatform(), arch: process.arch, target: null, env: "main", channel: null },
    ]);
    expect(recorder.calls[2]?.args.slice(1, 2)).toEqual(["project-1"]);
    expect(recorder.calls[2]?.args[3]).toMatchObject({
      url: "https://updates.test/lu",
      target: "default",
      notes: "fix",
    });
  });

  test("a named OS, CPU, target, env and channel go to the release lookup as given", async () => {
    const root = await makeTempRoot();
    const { script, recorder } = stubRelease();

    await script.pushUpdate(createFakeExecutor("workspace") as never, appOf(root), {
      ...options,
      platform: "windows",
      arch: "x64",
      target: "kiosk",
      env: "develop",
      channel: "pilot",
    });

    expect(recorder.calls[1]?.args.slice(1)).toEqual([
      { platform: "windows", arch: "x64", target: "kiosk", env: "develop", channel: "pilot" },
    ]);
  });

  test("refuses --pack or --public-env beside a desktop platform, --arch beside a phone, and --env local", async () => {
    const root = await makeTempRoot();
    const { script, recorder } = stubRelease();
    const push = (given: Partial<Parameters<CloudScript["pushUpdate"]>[2]>) =>
      script.pushUpdate(createFakeExecutor("workspace") as never, appOf(root), { ...options, ...given });

    await expect(push({ pack: "pack" })).rejects.toThrow("--pack and --public-env take a phone's web bundle");
    await expect(push({ platform: "macos", publicEnv: "{}" })).rejects.toThrow("--pack and --public-env");
    await expect(push({ platform: "android", arch: "arm64" })).rejects.toThrow(
      "--arch picks a desktop release's CPU; a phone's update is its web bundle.",
    );
    await expect(push({ env: "local" })).rejects.toThrow("A release with --env local is blocked.");
    expect(recorder.names()).toEqual([]);
  });

  test("the runner reads the one target's release and warns when its signer cannot be read", async () => {
    const root = await makeTempRoot();
    const warned: string[] = [];
    const app = { ...(appOf(root) as object), logger: { warn: (message: string) => warned.push(message) } } as never;
    const release = {
      signer: async () => ({ signer: null, unread: "codesign reads a macOS app's signer on macOS only" }),
    };
    const lookup = spyOn(NativeApp.prototype, "publishedRelease").mockResolvedValue({
      release: release as unknown as DesktopRelease,
      url: "https://updates.test/lu",
      exeName: "lu",
    });
    const given = { platform: "macos" as const, arch: "arm64" as const, env: "main" as const, channel: null };

    expect(await new CloudRunner().readRelease(app, { ...given, target: null })).toEqual({
      release: release as unknown as DesktopRelease,
      url: "https://updates.test/lu",
      signer: null,
      target: "default",
    });
    expect(lookup.mock.calls[0]).toEqual(["macos", { arch: "arm64", channel: null }]);
    expect(warned).toEqual(["release.json names no signer: codesign reads a macOS app's signer on macOS only."]);
    const several = { ...(appOf(root, { targets: { default: {}, kiosk: {} } }) as object), logger: { warn: () => 0 } };
    await expect(new CloudRunner().readRelease(several as never, { ...given, target: "all" })).rejects.toThrow(
      "push-update uploads one native target's release at a time; pass --target <name>.",
    );
  });

  test("uploads the release as one tar of the files its manifest names, and prints where installed apps read it", async () => {
    const root = await makeTempRoot();
    const release = await desktopFixture(path.join(root, "updates"));
    const stored: Uint8Array[] = [];
    const types: (string | null)[] = [];
    const storage = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        types.push(request.headers.get("content-type"));
        stored.push(new Uint8Array(await request.arrayBuffer()));
        return new Response(null);
      },
    });
    const announced: Record<string, unknown>[] = [];
    const apiAnswering = (answer: Record<string, unknown>) =>
      ({
        requestUpdateUpload: async (_devProjectId: string, upload: Record<string, unknown>) => {
          announced.push(upload);
          return {
            uploadId: "upload-1",
            uploadUrl: `http://127.0.0.1:${storage.port}/upload-1`,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            contentType: "application/x-tar",
          };
        },
        commitUpdateUpload: async () => answer,
      }) as unknown as CloudApi;
    const printed: string[] = [];
    spyOn(Logger, "rawLog").mockImplementation((message?: unknown) => {
      printed.push(String(message));
    });
    const push = (answer: Record<string, unknown>) =>
      new CloudRunner().pushRelease(apiAnswering(answer), "project-1", appOf(root), {
        release,
        url: "https://updates.test/lu",
        signer: { teamId: "ABCDE12345" },
        target: "default",
        notes: "fix",
      });

    try {
      const manifestUrl = "https://cdn.akanjs.com/p/lu/macos-arm64/main/app.json";
      await push({ id: "release-1", status: "published", problems: [], manifestUrl });
      await push({ id: "release-2", status: "staged", problems: ["unsigned build"] });
      const refusal = await push({ id: "release-3", status: "rejected", problems: ["another team's key"] }).catch(
        (error: unknown) => error,
      );

      expect(announced[0]).toMatchObject({
        appName: "lu",
        target: "default",
        platform: "macos",
        kind: "app",
        arch: "arm64",
        channel: "main",
        notes: "fix",
        size: stored[0]?.byteLength,
      });
      expect(types[0]).toBe("application/x-tar");
      const copy = path.join(root, "sent.tar");
      await Bun.write(copy, stored[0] ?? new Uint8Array());
      expect(Bun.spawnSync([tarCommand(), "-tf", copy]).stdout.toString().split(/\r?\n/).filter(Boolean)).toEqual([
        "./release.json",
        "./main/app.json",
        `./${release.manifest.archive.url}`,
      ]);
      const label = "lu default macos-arm64 on channel main";
      expect(printed).toEqual([
        `Published ${label}: release release-1 (1.0.0-1761700000, 3 files). Installed apps read ${manifestUrl}.`,
        `Staged ${label}: release release-2 (1.0.0-1761700000, 3 files). Publish it from the project's release screen; installed apps read https://updates.test/lu/macos-arm64/main/app.json.`,
        "The project noted:\n  - unsigned build",
      ]);
      expect(refusal).toBeInstanceOf(ExitCodeError);
      expect(refusal).toMatchObject({
        exitCode: 2,
        message: `The project rejected ${label}: release release-3:\n  - another team's key`,
      });
    } finally {
      storage.stop(true);
    }
  });
});

describe("push-update refused by the project", () => {
  const badRequest = (error: string, data?: Record<string, unknown>) =>
    new CloudHttpError(400, "Bad Request", "/commitUpdateUpload/project-1", JSON.stringify({ error, data }));
  const storage = () => Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(null) });
  const apiRefusing = (port: number | undefined, step: "request" | "commit", error: CloudHttpError) =>
    ({
      requestUpdateUpload: async () => {
        if (step === "request") throw error;
        return {
          uploadId: "upload-1",
          uploadUrl: `http://127.0.0.1:${port}/upload-1`,
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
          contentType: "application/x-tar",
        };
      },
      commitUpdateUpload: async () => {
        throw error;
      },
    }) as unknown as CloudApi;

  test("a 400 naming a release Err key exits 2 and prints the data it carried, on either step", async () => {
    const root = await makeTempRoot();
    const release = await desktopFixture(path.join(root, "updates"));
    const server = storage();
    const push = (step: "request" | "commit", error: CloudHttpError) =>
      new CloudRunner()
        .pushRelease(apiRefusing(server.port, step, error), "project-1", appOf(root), {
          release,
          url: "https://updates.test/lu",
          signer: null,
          target: "default",
          notes: null,
        })
        .catch((refusal: unknown) => refusal);

    try {
      const malformed = await push(
        "commit",
        badRequest("release.error.desktopMalformed", { reason: "a directory entry", path: "./app" }),
      );
      expect(malformed).toBeInstanceOf(ExitCodeError);
      expect(malformed).toMatchObject({
        exitCode: 2,
        message:
          'The project refused the request: release.error.desktopMalformed {"reason":"a directory entry","path":"./app"}.',
      });
      expect(await push("request", badRequest("release.error.uploadKindInvalid"))).toMatchObject({
        exitCode: 2,
        message: "The project refused the request: release.error.uploadKindInvalid.",
      });
      const other = await push("commit", badRequest("base.error.invalidArgument", { name: "notes" }));
      expect(other).not.toBeInstanceOf(ExitCodeError);
      expect(other).toMatchObject({
        message: 'The project refused the request: base.error.invalidArgument {"name":"notes"}.',
      });
    } finally {
      server.stop(true);
    }
  });

  test("a phone pack a release Err key refuses exits 2 too", async () => {
    const root = await makeTempRoot();
    const pack = await packFixture(path.join(root, "pack"));
    const server = storage();

    try {
      const refusal = await new CloudRunner()
        .pushUpdate(apiRefusing(server.port, "commit", badRequest("release.error.uploadEmbedded")), "project-1", pack, {
          channel: null,
          notes: null,
        })
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(ExitCodeError);
      expect(refusal).toMatchObject({ exitCode: 2 });
    } finally {
      server.stop(true);
    }
  });
});

describe("register-binary", () => {
  const storeBuild = async (root: string, bundle: Record<string, unknown> = {}) => {
    const bundlePath = path.join(root, "dist", "native", "lu", "default", "build", "android", "bundle.json");
    await writeJson(bundlePath, { schema: 1, web: { hash: "f".repeat(64) }, updates: { channel: "main" }, ...bundle });
    return bundlePath;
  };
  const uploadless = {
    requestUpdateUpload: async () => {
      throw new Error("nothing is uploaded for a refused store build");
    },
  } as unknown as CloudApi;
  const rebuild = "Run `akan release-android lu --target default --env main`, then register that build.";

  //? Every native build rewrites build/<platform>/bundle.json: a debug build after the release took its place.
  test("refuses a store build whose web bundle or channel is not the pack's", async () => {
    const root = await makeTempRoot();
    const pack = await packFixture(path.join(root, "pack"));
    const compare = spyOn(NativeApp, "compareBundles").mockResolvedValue({ compatible: true, problems: [] });
    const register = () =>
      new CloudRunner().registerBinary(uploadless, "project-1", appOf(root), pack, {
        distribution: "playStore",
        env: "main",
      });

    await storeBuild(root, { web: { hash: "e".repeat(64) }, updates: { channel: "debug" } });
    await expect(register()).rejects.toThrow(
      `is not this commit's --env main build: its web bundle differs from the pack's. ${rebuild}`,
    );
    expect(compare).not.toHaveBeenCalled();

    await storeBuild(root, { updates: { channel: "debug" } });
    await expect(register()).rejects.toThrow(
      `reads updates channel debug, and this commit's --env main pack is for main. ${rebuild}`,
    );
  });

  test("names how the store build differs natively, as pack-update --against does", async () => {
    const root = await makeTempRoot();
    const pack = await packFixture(path.join(root, "pack"));
    const bundlePath = await storeBuild(root);
    const compare = spyOn(NativeApp, "compareBundles").mockResolvedValue({
      compatible: false,
      problems: ["deep link schemes [lu] vs [] in the app"],
    });

    const refusal = await new CloudRunner()
      .registerBinary(uploadless, "project-1", appOf(root), pack, { distribution: "playStore", env: "main" })
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ExitCodeError);
    expect(refusal).toMatchObject({
      exitCode: 2,
      message: `The pack in ${pack.out} needs a new store build; it differs from the one ${bundlePath} came from:\n- deep link schemes [lu] vs [] in the app\n${rebuild}`,
    });
    expect(String(refusal)).not.toContain("provides native API");
    expect(compare).toHaveBeenCalledWith(path.join(root, "apps", "lu"), bundlePath, path.join(pack.out, "bundle.json"));
  });

  test("registers a matching store build on the pack's channel, and leaves no archive behind", async () => {
    const root = await makeTempRoot();
    const pack = await packFixture(path.join(root, "pack"));
    await storeBuild(root);
    spyOn(NativeApp, "compareBundles").mockResolvedValue({ compatible: true, problems: [] });
    const storage = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(null) });
    const registered: Record<string, unknown>[] = [];
    const api = {
      requestUpdateUpload: async () => ({
        uploadId: "upload-1",
        uploadUrl: `http://127.0.0.1:${storage.port}/upload-1`,
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
        contentType: "application/gzip",
      }),
      registerAppBinary: async (_devProjectId: string, binary: Record<string, unknown>) => {
        registered.push(binary);
        return { id: "binary-1" };
      },
    } as unknown as CloudApi;
    const tmpdir = process.env.TMPDIR;
    const scratch = path.join(root, "tmp");
    mkdirSync(scratch);
    process.env.TMPDIR = scratch;

    try {
      const binary = await new CloudRunner().registerBinary(api, "project-1", appOf(root), pack, {
        distribution: "playStore",
        env: "main",
      });
      expect(binary).toEqual({ id: "binary-1" });
      expect(registered).toMatchObject([
        { appName: "lu", target: "default", distribution: "playStore", packUploadId: "upload-1", channel: "main" },
      ]);
      expect(readdirSync(scratch)).toEqual([]);
    } finally {
      storage.stop(true);
      if (tmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = tmpdir;
    }
  });
});

describe("upload-secret on a piped stdin", () => {
  test("names the missing NAME and exits 2 at once, never printing the piped value", async () => {
    const root = await makeTempRoot();
    await writeText(path.join(root, "package.json"), '{ "name": "repo", "version": "1.0.0" }\n');
    await writeText(path.join(root, "tsconfig.json"), "{}\n");
    const entry = path.join(root, "cli.ts");
    await writeText(
      entry,
      [
        `import { runCommands } from ${JSON.stringify(Bun.resolveSync("@akanjs/devkit/command", import.meta.dir))};`,
        `import { CloudCommand } from ${JSON.stringify(path.join(import.meta.dir, "cloud.command.ts"))};`,
        "await runCommands(CloudCommand);",
        "",
      ].join("\n"),
    );
    const secret = "npm_FAKEtoken0123456789abcdefFAKE";
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_")));
    const proc = Bun.spawn(["bun", entry, "upload-secret", "--host", "http://127.0.0.1:9"], {
      cwd: root,
      stdin: new Blob([secret]),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, HOME: path.join(root, "home"), GIT_CEILING_DIRECTORIES: path.dirname(root) },
    });
    const hung = setTimeout(() => proc.kill(), 45_000);
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(hung);

    expect(`${stdout}${stderr}`).not.toContain(secret);
    expect(stdout).toContain("Missing argument 'name': stdin is not a terminal to prompt on");
    expect(code).toBe(2);
  }, 60_000);
});

describe("runner prompts on a stdin that is not a terminal", () => {
  const ownIsTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  beforeEach(() => {
    Object.defineProperty(process.stdin, "isTTY", { value: undefined, configurable: true });
  });
  afterEach(() => {
    if (ownIsTTY) Object.defineProperty(process.stdin, "isTTY", ownIsTTY);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  });

  test("an scp env download names the setting to use instead of asking for a server", async () => {
    const servers = spyOn(GlobalConfig, "getRemoteEnvServers").mockResolvedValue({});
    const workspace = createFakeExecutor("workspace", { workspaceRoot: "/repo" });

    await expect(new CloudRunner().downloadEnvByScp(workspace as never)).rejects.toThrow(
      "stdin is not a terminal to prompt on, so set AKAN_WORKSPACE_ID in the workspace .env to use Akan Cloud",
    );
    expect(servers).not.toHaveBeenCalled();
  });

  test("a Windows platform run with no target configured asks for none", async () => {
    spyOn(GlobalConfig, "getTestTargets").mockResolvedValue({});
    const save = spyOn(GlobalConfig, "setTestTargets").mockResolvedValue(undefined as never);

    await expect(
      new AkanReleaseRunner().startPlatformTests({ workspaceRoot: "/repo" } as never, ["windows"], ["akanjs"]),
    ).rejects.toThrow("No Windows test target is configured: stdin is not a terminal to prompt on");
    expect(save).not.toHaveBeenCalled();
  });

  test("a platform that did not pass stops the deploy instead of asking to go on without it", async () => {
    const result = { platform: "windows", policy: "warn", infraError: "unreachable", packages: [] };
    spyOn(PlatformTestRun, "verdict").mockReturnValue({ blocking: [], warning: [result] } as never);
    const run = { results: async () => [result], format: () => "", logDir: "/repo/local/platform-tests/1" };
    const log = spyOn(console, "log").mockImplementation(() => {});

    await expect(
      new AkanReleaseRunner().settlePlatformTests(run as never, {
        interactive: true,
        recordStreaks: false,
        checkDrift: false,
      }),
    ).rejects.toThrow("windows did not pass (unreachable) — /repo/local/platform-tests/1: stdin is not a terminal");
    log.mockRestore();
  });

  test("publishing asks for no confirmation it cannot get", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ "dist-tags": { rc: "2.1.0-rc.3" } }))) as never;
    const { root, workspace } = track(await makeCliTempWorkspace());
    for (const dir of ["pkgs/akanjs", "dist/pkgs/akanjs"])
      await writeJson(path.join(root, dir, "package.json"), { name: "akanjs", version: "2.1.0-rc.3" });
    const spawn = spyOn(workspace, "spawn").mockResolvedValue("");

    try {
      await expect(
        new AkanReleaseRunner().deployAkan(workspace, ["akanjs"], { registryUrl: "http://127.0.0.1:4873/", tag: "rc" }),
      ).rejects.toThrow("Publishing akanjs@2.1.0-rc.4 asks for a confirmation: stdin is not a terminal to prompt on");
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(spawn).not.toHaveBeenCalled();
  });
});
