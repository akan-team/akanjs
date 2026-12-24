import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const jenkinsfile = await Bun.file(path.join(import.meta.dir, "../../../Jenkinsfile")).text();
const commands = jenkinsfile
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.startsWith("sh "));
const remoteOf = (part: string) => {
  const index = commands.findIndex((line) => line.includes(part));
  return { index, script: /\\"(.*)\\""$/.exec(commands[index] ?? "")?.[1] ?? "" };
};
const image = "$REG_URL/$REPO_NAME/$app:$BRANCH";

describe("the pipeline's deploy", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rollout-"));
    fs.mkdirSync(path.join(dir, "repo/main/infra"), { recursive: true });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("pushes the build under its own tag before it deploys that tag, and brings it in once", () => {
    const pushed = remoteOf(`docker push ${image}-$env.BUILD_NUMBER`).index;
    const deployed = remoteOf("helm upgrade app").index;
    expect(pushed).toBeGreaterThan(-1);
    expect(deployed).toBeGreaterThan(pushed);
    expect(commands[deployed]).toContain("--set image.tag=$BRANCH-$env.BUILD_NUMBER ");
    expect(jenkinsfile).not.toContain("rollout restart");
  });

  it("waits for the new pods, and fails with what they say when they are not ready", () => {
    const { index, script } = remoteOf("kubectl rollout status");
    expect(index).toBe(remoteOf("helm upgrade app").index + 1);
    const run = (rolloutExit: number) => {
      const calls = path.join(dir, "calls");
      fs.rmSync(calls, { force: true });
      fs.writeFileSync(
        path.join(dir, "kubectl"),
        `#!/bin/sh\necho "$1 $2" >> ${calls}\nif [ "$1" = rollout ]; then exit ${rolloutExit}; fi\nexit 1\n`,
        { mode: 0o755 },
      );
      const release = "-n demo-main --kubeconfig master/demo.yaml";
      const values: Record<string, string | undefined> = { REPO_NAME: "repo", BRANCH: "main", app: "demo", release };
      const result = Bun.spawnSync(["sh", "-c", script.replace(/\$(\w+)/g, (match, name) => values[name] ?? match)], {
        cwd: dir,
        env: { PATH: `${dir}:${process.env.PATH}` },
        stderr: "pipe",
      });
      return {
        exitCode: result.exitCode,
        stderr: result.stderr.toString(),
        calls: fs.readFileSync(calls, "utf8").trim().split("\n"),
      };
    };

    expect(run(0)).toEqual({ exitCode: 0, stderr: "", calls: ["rollout status"] });
    const failed = run(1);
    expect(failed.exitCode).toBe(1);
    expect(failed.calls).toEqual(["rollout status", "get pods", "describe pods", "logs -l"]);
    expect(failed.stderr).toContain("The new pods of demo-main are not ready");
    expect(failed.stderr).toContain("helm rollback app -n demo-main");
  });
});
