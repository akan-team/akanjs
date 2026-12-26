import path from "node:path";
import { GitRevision } from "@akanjs/devkit/workspace/gitRevision";

/**
 * The commit a branch left its base at, built beside the branch by its own tools on the same machine, so what the two
 * builds differ in is what the branch adds. It stays in `local/gate-base` for the next run.
 */
export class BaseBuild {
  readonly sha: string;
  readonly root: string;
  readonly #repoRoot: string;

  private constructor(repoRoot: string, sha: string) {
    this.#repoRoot = repoRoot;
    this.sha = sha;
    this.root = path.join(repoRoot, "local", "gate-base");
  }

  static async of(repoRoot: string, ref: string, apps: string[]) {
    const { sha, error } = await new GitRevision(repoRoot).forkPointOf(ref, { strict: true });
    if (!sha) throw new Error(error);
    const base = new BaseBuild(repoRoot, sha);
    await base.#build(apps);
    return base;
  }

  async #build(apps: string[]) {
    const marker = Bun.file(path.join(this.root, "local", "gate-base.json"));
    const built = (await marker.json().catch(() => null)) as { sha: string; apps: string[] } | null;
    const missing = apps.filter((app) => built?.sha !== this.sha || !built.apps.includes(app));
    if (!missing.length) return;
    console.info(`\nbuilding ${missing.join(" and ")} of ${this.sha.slice(0, 10)}, which this branch is held against`);
    if (built?.sha !== this.sha) {
      const isThere = await Bun.file(path.join(this.root, ".git")).exists();
      if (isThere) await BaseBuild.#run(this.root, ["git", "checkout", "--quiet", "--detach", "--force", this.sha]);
      else
        await BaseBuild.#run(this.#repoRoot, [
          "git",
          "worktree",
          "add",
          "--quiet",
          "--force",
          "--detach",
          this.root,
          this.sha,
        ]);
      await BaseBuild.#run(this.root, ["bun", "install", "--frozen-lockfile"]);
      await BaseBuild.#run(this.root, ["bun", "run", "buildAkan"]);
    }
    for (const app of missing) await BaseBuild.#run(this.root, ["bun", "run", "runAkan", "build", app, "--fast"]);
    const kept = built?.sha === this.sha ? built.apps : [];
    await Bun.write(marker, `${JSON.stringify({ sha: this.sha, apps: [...kept, ...missing] })}\n`);
  }

  static async #run(cwd: string, command: string[]) {
    const proc = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) throw new Error(`${command.join(" ")} failed in ${cwd}:\n${stdout}${stderr}`);
  }
}
