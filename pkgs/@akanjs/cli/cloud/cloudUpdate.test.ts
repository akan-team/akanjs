import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type CliError, CommandContainer, getArgMetas } from "@akanjs/devkit/command";
import { createCallRecorder, createFakeExecutor } from "@akanjs/devkit/test/testHelpers";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { Logger } from "akanjs/common";
import { CloudCommand } from "./cloud.command";
import { CloudRunner } from "./cloud.runner";
import { CloudScript } from "./cloud.script";

const originalFetch = globalThis.fetch;
const tags = { latest: "4.0.0", rc: "4.0.1-rc.12" };

beforeEach(() => {
  globalThis.fetch = mock(async (url: string) => {
    if (!/\/\d+\.\d+\.\d+[^/]*$/.test(url))
      return Response.json({
        "dist-tags": tags,
        versions: Object.fromEntries(Object.values(tags).map((v) => [v, {}])),
      });
    return Response.json({ dist: { tarball: `${url}.tgz` }, peerDependencies: { react: "19.9.0" } });
  }) as never;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  CommandContainer.clear();
});

const workspaceOn = (akanjs: string, spawn?: (command: string, args: string[]) => Promise<string>) => {
  const recorder = createCallRecorder();
  const packageJson: PackageJson = { name: "repo", version: "0.0.1", description: "", dependencies: { akanjs } };
  const workspace = createFakeExecutor(
    "workspace",
    {
      exists: async () => true,
      getPackageJson: async () => structuredClone(packageJson),
      setPackageJson: async (next: PackageJson) => {
        recorder.record("setPackageJson", next.dependencies?.akanjs);
        Object.assign(packageJson, next);
      },
      ...(spawn
        ? {
            spawn: async (command: string, args: string[]) => {
              recorder.record("workspace.spawn", command, args);
              return await spawn(command, args);
            },
          }
        : {}),
    },
    recorder,
  );
  const steps = () =>
    recorder.calls.map(({ name, args }) =>
      name === "setPackageJson" ? args[0] : [args[0], ...(args[1] as string[])].join(" "),
    );
  return { workspace: workspace as never, steps };
};

const failureOf = async (update: Promise<unknown>) => {
  try {
    await update;
  } catch (error) {
    return error as CliError;
  }
  throw new Error("the update went through");
};

describe("akan update", () => {
  test("refuses to take a prerelease workspace below its version, and names the tag it is on", async () => {
    const { workspace, steps } = workspaceOn("4.0.1-rc.10");
    const refused = await failureOf(new CloudRunner().update(workspace, null));
    expect([refused.code, refused.exitCode]).toEqual(["refused", 2]);
    expect(refused.message).toBe(
      [
        "This workspace is on akanjs 4.0.1-rc.10, and the `latest` release, 4.0.0, is older, so nothing was changed.",
        "Run `akan update --tag rc` for the newest `rc` release, or `akan update --tag latest` to go back to 4.0.0.",
      ].join("\n"),
    );
    expect(steps()).toEqual([]);
  });

  test("goes to an older release when the tag is named, and up without one", async () => {
    const down = workspaceOn("4.0.1-rc.10");
    expect(await new CloudRunner().update(down.workspace, "latest")).toEqual({ from: "4.0.1-rc.10", to: "4.0.0" });
    expect(down.steps()).toEqual(["4.0.0", "bun install", "bun add -g @akanjs/cli@4.0.0"]);

    const up = workspaceOn("3.5.2");
    expect(await new CloudRunner().update(up.workspace, null)).toEqual({ from: "3.5.2", to: "4.0.0" });
    expect(up.steps()).toEqual(["4.0.0", "bun install", "bun add -g @akanjs/cli@4.0.0"]);
  });

  test("the command tells a tag left out from one that is named", async () => {
    const tag = getArgMetas(CloudCommand, "update")[1].find((meta) => meta.name === "tag");
    expect(tag?.argsOption).toMatchObject({ nullable: true });
    expect(tag?.argsOption.default).toBeUndefined();
  });

  test("leaves the global CLI alone when the workspace's install fails, and says how to finish", async () => {
    const { workspace, steps } = workspaceOn("4.0.1-rc.10", async (_command, args) => {
      if (args[0] === "install") throw new Error("bun install failed");
      return "";
    });
    const failed = await failureOf(new CloudRunner().update(workspace, "rc"));
    expect(steps()).toEqual(["4.0.1-rc.12", "bun install"]);
    expect(failed.message).toBe(
      "package.json now names akanjs 4.0.1-rc.12, but `bun install` failed, and the global akan was not touched. To finish: run `bun install`, then `bun add -g @akanjs/cli@4.0.1-rc.12`.",
    );
    expect((failed.cause as Error).message).toBe("bun install failed");
  });

  test("says the workspace has moved when only the global install fails", async () => {
    const { workspace, steps } = workspaceOn("4.0.1-rc.10", async (_command, args) => {
      if (args[0] === "add") throw new Error("EACCES");
      return "";
    });
    const failed = await failureOf(new CloudRunner().update(workspace, "rc", { registryUrl: "http://127.0.0.1:4873" }));
    expect(steps().at(-1)).toBe("bun add -g @akanjs/cli@4.0.1-rc.12 --registry http://127.0.0.1:4873");
    expect(failed.message).toBe(
      "This workspace is on akanjs 4.0.1-rc.12 now, but the global akan could not be moved to it. To finish: run `bun add -g @akanjs/cli@4.0.1-rc.12 --registry http://127.0.0.1:4873`.",
    );
    expect((failed.cause as Error).message).toBe("EACCES");
  });

  test("reports the move and the step that follows it", async () => {
    const script = CommandContainer.get(CloudScript);
    script.cloudRunner.update = async () => ({ from: "4.0.1-rc.10", to: "4.0.1-rc.12" });
    script.libraryRunner.librariesBehind = async () => ["util", "shared"].map((name) => ({ name, version: "4.0.0" }));
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    const recorder = createCallRecorder();
    await script.update(createFakeExecutor("workspace", {}, recorder) as never, "rc");
    expect(recorder.calls.find((call) => call.name === "spinner.succeed")?.args[0]).toBe(
      "akanjs 4.0.1-rc.10 → 4.0.1-rc.12, in this workspace and the global CLI, whose version is below. Run `akan agent install` next: it brings the agent guide to this release.",
    );
    expect(printed.mock.calls.at(-1)?.[0]).toBe(
      "Still of an older release: libs/util (4.0.0) and libs/shared (4.0.0). To merge this one in, commit your work, then run `akan update-library util`, then `akan update-library shared`, then `akan verify`; your edits stay.",
    );

    script.libraryRunner.librariesBehind = async () => {
      throw new Error("no network");
    };
    printed.mockClear();
    await script.update(createFakeExecutor("workspace", {}, recorder) as never, "rc");
    expect(printed).not.toHaveBeenCalled();
    printed.mockRestore();
  });
});
