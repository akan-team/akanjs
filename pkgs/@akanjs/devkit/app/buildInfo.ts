import type { App } from "../command";

//* What `akan.build.json` says of a build.
export class BuildInfo {
  static of(app: App, akanVersion: string) {
    return {
      buildId: BuildInfo.#idOf(app.workspace.workspaceRoot),
      akanVersion,
      builtAt: new Date().toISOString(),
      //? A bundled package that reads files beside itself finds them from a copy of this folder too.
      distDir: app.dist.cwdPath,
    };
  }

  //* Read back at runtime as `buildId` on the ops channel; a deployment's own AKAN_BUILD_ID still wins over it there.
  static #idOf(cwd: string) {
    const fromEnv = process.env.AKAN_BUILD_ID?.trim();
    if (fromEnv) return fromEnv;
    const sha = Bun.spawnSync(["git", "rev-parse", "--short=12", "HEAD"], { cwd, stderr: "ignore" });
    if (sha.exitCode !== 0) return null;
    const dirty = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=no"], { cwd, stderr: "ignore" });
    const suffix = dirty.exitCode === 0 && dirty.stdout.toString().trim() ? "-dirty" : "";
    return `${sha.stdout.toString().trim()}${suffix}`;
  }
}
