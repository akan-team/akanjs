import { rm } from "node:fs/promises";
import path from "node:path";
import type { Executor } from "../executors";
import { SlicePlanner } from "../workspace/slicePlanner";
import { SubspaceFiles } from "./subspaceFiles";

// Git itself writes the files: a system's `tar` reads a name in a character set of its own, Windows' for good. Only
// what the commit holds is written, so generated barrels, lib symlinks, env values and secrets never enter.
export class SubspaceExport {
  //? Git for Windows converts line ends, and refuses a path over 260 characters, unless it is told otherwise.
  static readonly settings = { "core.autocrlf": "false", "core.longpaths": "true" };

  static async #feed(repo: Executor, args: string[], entries: string[], env: NodeJS.ProcessEnv = process.env) {
    const stdin = new Blob([entries.map((entry) => `${entry}\0`).join("")]);
    const proc = Bun.spawn(["git", ...args], { cwd: repo.cwdPath, env, stdin, stdout: "pipe", stderr: "pipe" });
    const [answer, problem, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(`git ${args.join(" ")} failed in ${repo.cwdPath}: ${problem.trim()}`);
    return answer;
  }

  static #foldersOf(file: string) {
    const names = file.split("/").slice(0, -1);
    return names.map((_, idx) => `${names.slice(0, idx + 1).join("/")}/`);
  }

  //* Also a folder of that name further down, such as `infra/apps/`: it may name apps of another customer.
  static #isRootFile(file: string) {
    return !file
      .split("/")
      .slice(0, -1)
      .some((name) => SlicePlanner.memberDirs.includes(name));
  }

  readonly #workspace: Executor;
  readonly #clone: Executor;
  readonly #indexFile: string;
  #written = new Map<string, string>();

  constructor(workspace: Executor, clone: Executor) {
    this.#workspace = workspace;
    this.#clone = clone;
    this.#indexFile = path.join(clone.cwdPath, ".git/akan-export-index");
  }

  /** Lays the workspace's root files and the folders `dirs` of its commit over what the clone has. */
  async write(dirs: string[]) {
    const tracked = [...(await SubspaceFiles.of(this.#workspace, "HEAD"))].filter(
      ([file]) => SubspaceExport.#isRootFile(file) || dirs.some((dir) => file.startsWith(`${dir}/`)),
    );
    const held = await this.#heldBack(tracked.map(([file]) => file));
    this.#written = new Map(tracked.filter(([file]) => !held.has(file)));

    const env = { ...process.env, GIT_INDEX_FILE: this.#indexFile };
    const settings = Object.entries(SubspaceExport.settings).flatMap(([key, value]) => ["-c", `${key}=${value}`]);
    const prefix = path.relative(this.#workspace.cwdPath, this.#clone.cwdPath).split(path.sep).join("/");
    await this.#dropIndex();
    try {
      const entries = [...this.#written].map(([file, version]) => `${version}\t${file}`);
      await SubspaceExport.#feed(this.#workspace, ["update-index", "-z", "--index-info"], entries, env);
      const checkout = ["checkout-index", "--all", "--force", `--prefix=${prefix}/`];
      await this.#workspace.spawn("git", [...settings, ...checkout], { env });
    } finally {
      await this.#dropIndex();
    }
  }

  // A Windows disk holds no executable bit, and a link only for who may make one: git writes the link's target into a
  // plain file there and would commit it as such.
  async stage() {
    await this.#clone.spawn("git", ["add", "-A"]);
    const staged = await SubspaceFiles.staged(this.#clone);
    const lost = [...this.#written].filter(([file, version]) => {
      const now = staged.get(file);
      return !!now && now !== version && now.split(" ")[1] === version.split(" ")[1];
    });
    if (!lost.length) return;
    const entries = lost.map(([file, version]) => `${version}\t${file}`);
    await SubspaceExport.#feed(this.#clone, ["update-index", "-z", "--index-info"], entries);
  }

  /** The files `export-ignore` names, by themselves or by a folder above them. */
  async #heldBack(files: string[]) {
    const asked = [...new Set(files.flatMap((file) => [file, ...SubspaceExport.#foldersOf(file)]))];
    const answer = await SubspaceExport.#feed(this.#workspace, ["check-attr", "-z", "--stdin", "export-ignore"], asked);
    const fields = answer.split("\0");
    const named = new Set(fields.filter((_, idx) => idx % 3 === 0 && fields[idx + 2] === "set"));
    return new Set(
      files.filter((file) => [file, ...SubspaceExport.#foldersOf(file)].some((entry) => named.has(entry))),
    );
  }

  async #dropIndex() {
    await Promise.all(
      [this.#indexFile, `${this.#indexFile}.lock`].map(async (file) => await rm(file, { force: true })),
    );
  }
}
