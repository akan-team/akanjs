import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scripts = path.join(import.meta.dir, "../../master/registry");
const digestOf = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

describe("the pipeline's image cleanup", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-image-cleanup-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("leaves a branch its newest five builds on the build host, and every other branch and project its own", () => {
    const images = [
      ...[8, 9, 10, 11, 12, 13, 112].map((build) => `registry.example/repo/web main-${build}`),
      ...[1, 2].map((build) => `registry.example/repo/api main-${build}`),
      ...[1, 2, 3, 4, 5, 6].map((build) => `registry.example/repo/domain develop-${build}`),
      ...[1, 2, 3, 4, 5, 6].map((build) => `registry.example/other/web main-${build}`),
      "registry.example/repo/web main-live",
      "registry.example/repo/web <none>",
    ];
    fs.writeFileSync(
      path.join(dir, "docker"),
      `#!/bin/sh\nif [ "$1" = images ]; then cat <<'E'\n${images.join("\n")}\nE\nelse echo "$@" >> ${dir}/calls; fi\n`,
      { mode: 0o755 },
    );
    const result = Bun.spawnSync(["bash", path.join(scripts, "cleanup-agent.sh"), "registry.example/repo", "main"], {
      env: { PATH: `${dir}:${process.env.PATH}` },
      stderr: "pipe",
    });
    expect({ exitCode: result.exitCode, stderr: result.stderr.toString() }).toEqual({ exitCode: 0, stderr: "" });
    expect(fs.readFileSync(path.join(dir, "calls"), "utf8")).toBe(
      "rmi -f registry.example/repo/web:main-9 registry.example/repo/web:main-8\n",
    );
  });

  it("leaves a branch the five builds pushed last in the registry, with the manifests another tag still names", async () => {
    const registry = path.join(dir, "registry");
    const manifests = path.join(registry, "repositories/repo/web/_manifests");
    const tag = (name: string, content: string, pushedAt: number) => {
      const digest = digestOf(content);
      const blob = path.join(registry, "blobs/sha256", digest.slice(0, 2), digest);
      const links = [path.join(manifests, "tags", name, "current"), path.join(manifests, "revisions/sha256", digest)];
      for (const folder of [blob, ...links]) fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(blob, "data"), content);
      for (const folder of links) fs.writeFileSync(path.join(folder, "link"), `sha256:${digest}`);
      fs.utimesSync(path.join(manifests, "tags", name), pushedAt, pushedAt);
    };
    for (const [index, build] of [96, 97, 98, 99, 100, 1, 2, 3].entries())
      tag(`main-${build}`, `main ${build}`, 1_700_000_000 + index);
    tag("main-95", "main 3", 1_600_000_000);
    tag("main-live", "main 3", 1_700_000_100);
    tag("main-next-1", "main-next 1", 1_600_000_000);
    for (const build of [1, 2, 3, 4, 5, 6]) tag(`develop-${build}`, `develop ${build}`, 1_600_000_000 + build);

    fs.mkdirSync(path.join(dir, "master/registry"), { recursive: true });
    fs.mkdirSync(path.join(dir, "master/jenkins"));
    fs.copyFileSync(path.join(scripts, "cleanup-registry.sh"), path.join(dir, "master/registry/cleanup-registry.sh"));
    fs.writeFileSync(path.join(dir, "master/jenkins/credentials.sh"), "");
    const deleted: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => {
        deleted.push(`${req.method} ${new URL(req.url).pathname}`);
        return new Response(null, { status: 202 });
      },
    });
    const run = async (...args: string[]) => {
      deleted.length = 0;
      const child = Bun.spawn(["bash", path.join(dir, "master/registry/cleanup-registry.sh"), ...args], {
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          REGISTRY_DIR: path.join(registry, "repositories"),
          REGISTRY_URL: server.url.origin,
        },
        stdout: "ignore",
        stderr: "ignore",
      });
      expect(await child.exited).toBe(0);
      return deleted.toSorted();
    };
    const manifestOf = (content: string) => `DELETE /v2/repo/web/manifests/sha256:${digestOf(content)}`;
    try {
      expect(await run("repo", "main")).toEqual(["main 96", "main 97", "main 98"].map(manifestOf).toSorted());
      expect(await run("repo")).toEqual([]);
    } finally {
      await server.stop(true);
    }
  });
});
