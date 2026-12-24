import os from "node:os";
import path from "node:path";
import { AffectedTests } from "./affected/AffectedTests";

/**
 * The tests a change can turn red, for the loop between two edits. Before a pull request, run them all: `testPkgs`.
 *
 *   bun run testChanged                    what this branch changed since it left main, committed or not
 *   bun run testChanged --since=<ref>      what changed since <ref> (`HEAD` for only what is not committed)
 *   bun run testChanged --list             name the test files and run none
 *   bun run testChanged --parallel=<n>     bun processes per package (default: half the cores)
 *
 * Exits non-zero when a test fails.
 */
class ChangedRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #mains = ["upstream/main", "origin/main", "main"];
  static readonly #options = ["--since=", "--parallel=", "--list"];

  readonly #args: string[];

  constructor(args: string[]) {
    const unknown = args.find((arg) => !ChangedRun.#options.some((option) => arg.startsWith(option)));
    if (unknown) throw new Error(`testChanged takes --since=<ref>, --parallel=<n> and --list, not "${unknown}"`);
    this.#args = args;
  }

  async run() {
    const since = this.#valueOf("--since=") ?? ChangedRun.#forkPoint();
    const changed = ChangedRun.#changedSince(since);
    const { tests, unbounded, untested } = new AffectedTests(ChangedRun.#root).select(changed);
    const count = [...tests.values()].reduce((sum, files) => sum + files.length, 0);
    console.info(`${changed.length} files changed since ${since.slice(0, 12)}; ${count} test files can see them.`);
    if (this.#args.includes("--list")) {
      for (const [folder, files] of tests) for (const file of files) console.info(`  ${folder}/${file}`);
      return ChangedRun.#note(tests, unbounded, untested, []);
    }
    const parallel = Number(this.#valueOf("--parallel=") ?? Math.max(1, Math.floor(os.availableParallelism() / 2)));
    if (tests.size && (await ChangedRun.#spawn(["bun", "run", "buildAkan"])) !== 0) return 1;
    const failed: string[] = [];
    for (const [folder, files] of tests) {
      console.info(`\n== ${folder} (${files.length} files)`);
      if ((await ChangedRun.#test(folder, files, parallel)) !== 0) failed.push(folder);
    }
    return ChangedRun.#note(tests, unbounded, untested, failed);
  }

  static #note(tests: Map<string, string[]>, unbounded: string[], untested: string[], failed: string[]) {
    const code = untested.filter((file) => /\.[jt]sx?$/.test(file));
    if (code.length) console.info(`\nNo test reaches ${code.join(", ")}.`);
    if ([...tests.values()].flat().some((file) => file.includes(".conformance.")))
      console.info(
        "\nThe conformance suites above ran without Postgres and Redis: bun run testConformance gives them both.",
      );
    if (unbounded.length) console.info(`\n${unbounded.join(", ")} can reach any test: only bun run testPkgs answers.`);
    if (failed.length) console.info(`\nFAIL  ${failed.join(", ")}`);
    return failed.length ? 1 : 0;
  }

  static async #test(folder: string, files: string[], parallel: number) {
    const [top, name] = folder.split("/");
    if (top === "infra") return await ChangedRun.#spawn(["bun", "test", "--isolate", ...files], folder);
    const { name: packageName } = await Bun.file(path.join(ChangedRun.#root, folder, "package.json")).json();
    const target = top === "pkgs" ? packageName : name;
    const processes = Math.min(parallel, files.length);
    return await ChangedRun.#spawn(["bun", "run", "runAkan", "test", target, ...files, `--parallel=${processes}`]);
  }

  static #forkPoint() {
    const main = ChangedRun.#mains.find((ref) => ChangedRun.#git(["rev-parse", "--verify", "--quiet", ref]) !== null);
    const forkPoint = main && ChangedRun.#git(["merge-base", main, "HEAD"]);
    if (!forkPoint) throw new Error("no main branch to compare with; name a commit with --since=<ref>");
    return forkPoint;
  }

  static #changedSince(since: string) {
    const tracked = ChangedRun.#git(["diff", "--name-only", "--no-renames", since, "--"]);
    if (tracked === null) throw new Error(`git knows no commit named "${since}"`);
    const untracked = ChangedRun.#git(["ls-files", "--others", "--exclude-standard"]) ?? "";
    return [...new Set(`${tracked}\n${untracked}`.split("\n").filter(Boolean))];
  }

  static #git(args: string[]) {
    const { exitCode, stdout } = Bun.spawnSync(["git", "-c", "core.quotePath=false", ...args], {
      cwd: ChangedRun.#root,
      stderr: "ignore",
    });
    return exitCode === 0 ? stdout.toString().trim() : null;
  }

  static async #spawn(command: string[], cwd = "") {
    const proc = Bun.spawn(command, { cwd: path.join(ChangedRun.#root, cwd), stdout: "inherit", stderr: "inherit" });
    return await proc.exited;
  }

  #valueOf(option: string) {
    return this.#args.find((arg) => arg.startsWith(option))?.slice(option.length) || null;
  }
}

process.exit(await new ChangedRun(process.argv.slice(2)).run());
