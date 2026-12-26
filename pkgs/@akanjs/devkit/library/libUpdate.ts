import { lstat, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CommandExecutionError, Executor, type LibExecutor } from "../executors";
import { CliError } from "../util/cliError";
import { JsonFormatter } from "../util/jsonFormatter";
import { GitRevision } from "../workspace/gitRevision";
import { LibSource, type LibSourceStamp } from "../workspace/libSource";
import type { PackageJson } from "../workspace/types";
import { LibManifestMerge } from "./libManifestMerge";
import { LibReleasedTree } from "./libReleasedTree";
import { type LibRelease, LibReleases } from "./libReleases";
import { pipedGit } from "./pipedGit";

export interface LibUpdateConflict {
  file: string;
  /** Absent where both changed the same lines and git left its markers. */
  reason?: string;
}

export interface LibUpdateResult {
  changed: number;
  removed: number;
  conflicts: LibUpdateConflict[];
  /** Files of `env/` the release has another version of: a new key may be in one. */
  keptEnv: string[];
  /** Packages the older release listed and the new one does not. */
  dropped: string[];
  /** The library's manifest as merged; the file itself may hold conflict markers. */
  manifest: PackageJson;
}

/** A file's path below the library's folder, and its `<mode> <blob>`. */
type Tree = Map<string, string>;

interface Sides {
  ours: Tree;
  base: Tree;
  theirs: Tree;
}

interface IgnoredFile {
  file: string;
  before: string | undefined;
  after: string | undefined;
}

const manifestFile = "package.json";
const shownOf = (files: string[]) =>
  files.length > 5 ? `${files.slice(0, 5).join(", ")} and ${files.length - 5} more` : files.join(", ");
const packagesOf = ({ dependencies, devDependencies }: PackageJson) =>
  Object.keys({ ...dependencies, ...devDependencies });
const blobOf = (entry: string) => entry.split(" ")[1] ?? "";
const textOf = (bytes: Uint8Array) => LibSource.asCommitted(new TextDecoder().decode(bytes));
const isSameFile = (a: Uint8Array | null, b: Uint8Array | null) =>
  a === null || b === null ? a === b : Buffer.from(a).equals(b) || textOf(a) === textOf(b);

//* The merge is git's own cherry-pick of a commit that differs from its parent as the two releases do, in the library's
//* folder alone: it follows a rename, keeps an edited file the release dropped, and refuses before it writes. A patch
//* applied with `git apply --3way` is refused whole when it deletes an edited file.
export class LibUpdate {
  //? No ref names the two commits and nothing is committed on them, so nobody sees their author.
  static readonly #author = Object.fromEntries(
    ["GIT_AUTHOR", "GIT_COMMITTER"].flatMap((who) => [
      [`${who}_NAME`, "akan"],
      [`${who}_EMAIL`, "akan@localhost"],
    ]),
  );
  //? With `directoryRenames` git moves an app's own file along with a folder the release renamed, and `rerere` stages an
  //? old answer to a new conflict.
  static readonly #mergeConfig = [
    ...["core.hooksPath=/dev/null", "rerere.enabled=false"],
    ...["merge.renames=true", "merge.directoryRenames=false"],
  ].flatMap((setting) => ["-c", setting]);

  readonly #lib: LibExecutor;
  readonly #top: Executor;
  /** The library's folder as git names it: from the top of the repository, which may be above the workspace. */
  readonly #folder: string;

  private constructor(lib: LibExecutor, top: string, prefix: string) {
    this.#lib = lib;
    this.#top = new Executor("git", top);
    this.#folder = `${prefix}libs/${lib.name}/`;
  }

  static async open(lib: LibExecutor) {
    const { workspace } = lib;
    if (!(await workspace.isInsideGitWorkTree()))
      throw new CliError(
        "refused",
        "Git merges an update, and this workspace is in no git repository. Run `git init`, commit, then run this again.",
      );
    const [top = "", prefix = ""] = await Promise.all(
      ["--show-toplevel", "--show-prefix"].map(async (flag) =>
        (await workspace.spawn("git", ["rev-parse", flag])).replace(/\r?\n$/, ""),
      ),
    );
    const update = new LibUpdate(lib, top, prefix);
    const unmerged = [...(await update.#unmerged()).keys()];
    if (unmerged.length)
      throw new CliError("refused", `Resolve and \`git add\` the conflicts git has open first: ${shownOf(unmerged)}.`);
    return update;
  }

  /** The stamp as git's index has it: one in the folder alone may be of an update that stopped halfway. */
  async stagedStamp() {
    const entry = (await this.#git(["--literal-pathspecs", "ls-files", "-s", "--", `${this.#folder}${manifestFile}`]))
      .split(" ")
      .at(1);
    if (!entry) return null;
    const { akan } = JSON.parse(await this.#git(["cat-file", "blob", entry])) as {
      akan?: { source?: LibSourceStamp };
    };
    return akan?.source ?? null;
  }

  /** A commit is all git can give back, so work that is in none stops the update. */
  async refuseUncommitted() {
    const folder = `libs/${this.#lib.name}`;
    const changed = await this.#lib.workspace.tryChangedFiles([folder]);
    if (!changed?.length) return;
    const shown = shownOf(changed.map((file) => file.slice(folder.length + 1)));
    const { place, content } = await this.#runningMark();
    if ((await readFile(place, "utf8").catch(() => null)) === content)
      throw new CliError(
        "refused",
        `An update of ${folder} was stopped halfway and left changes that are in no commit (${shown}). If none of them is yours, \`${LibUpdate.undoCommand(this.#lib.name)}\` takes back what it changed and \`git clean -i ${folder}\` asks about each file it added; then run this again.`,
      );
    throw new CliError(
      "refused",
      `${folder} has changes that are in no commit (${shown}). Commit them, or set them aside, then run this again.`,
    );
  }

  static undoCommand(libName: string) {
    return `git restore --staged --worktree libs/${libName}`;
  }

  async merge(releases: LibReleases, origin: string, from: LibRelease, to: LibRelease): Promise<LibUpdateResult> {
    const scratch = await mkdtemp(path.join(tmpdir(), "akan-library-"));
    try {
      const now = (await this.#git(["write-tree"])).trim();
      const ours = await this.#treeOf(now, this.#folder);
      if (!ours.has(manifestFile))
        throw new CliError(
          "refused",
          `Git does not track libs/${this.#lib.name}, so there is no copy to merge into. Commit it, then run this again.`,
        );
      const [before = "", after = ""] = await releases.bringTrees(this.#lib.name, [from, to], scratch);
      const sides: Sides = { ours, base: await this.#treeOf(before), theirs: await this.#treeOf(after) };
      const ignored = await this.#takeIgnored(sides);
      const stamp = LibSource.stampOf({ origin, ...to }, await this.#hashOf(after, sides.theirs));
      const { manifest, dropped, isStampAlone } = await this.#mergeManifest(sides, stamp);
      const keptEnv = [...sides.theirs].flatMap(([file, entry]) =>
        LibSource.isKept(file) && entry !== sides.base.get(file) && entry !== ours.get(file) ? [file] : [],
      );
      for (const side of [sides.base, sides.theirs]) LibUpdate.#keepOurs(side, ours);
      await this.#refuseStrays(sides);

      const [was, is] = [from, to].map((release) => LibReleases.labelOf(release));
      const base = await this.#commit(
        await this.#write(now, ours, sides.base, scratch),
        `libs/${this.#lib.name} ${was}`,
      );
      const theirs = await this.#write(now, ours, sides.theirs, scratch);
      await this.#pick(await this.#commit(theirs, `Update libs/${this.#lib.name} from ${was} to ${is}`, base));
      await new LibReleasedTree(this.#lib).write({ sha: to.sha, tree: theirs });
      const conflicts = [...(await this.#conflicts(`${is}`)), ...(await this.#writeIgnored(ignored, `${is}`))];
      return { ...(await this.#countSince(now, isStampAlone)), conflicts, keptEnv, dropped, manifest };
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  //* Killed while git writes, an update leaves files that read as edits. The commit it started from tells its mark from
  //* one that outlived it.
  async #runningMark() {
    const place = (await this.#git(["rev-parse", "--git-path", "akan-library-update"])).replace(/\r?\n$/, "");
    const head = await this.#git(["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "");
    return { place: path.resolve(this.#top.cwdPath, place), content: `${this.#folder}\n${head}` };
  }

  async #git(args: string[], env: Record<string, string> = {}) {
    return await this.#top.spawn("git", args, { env: { ...process.env, ...env } });
  }

  async #treeOf(tree: string, folder = ""): Promise<Tree> {
    const listed = await this.#git(["ls-tree", "-r", "-z", "--full-tree", tree, ...(folder ? ["--", folder] : [])]);
    const files: Tree = new Map();
    for (const line of listed.split("\0")) {
      const [, mode, blob, file] = /^(\d{6}) \w+ ([0-9a-f]+)\t(.+)$/s.exec(line) ?? [];
      if (mode && blob && file) files.set(file.slice(folder.length), `${mode} ${blob}`);
    }
    return files;
  }

  //* `env/` belongs to the workspace that deploys, so neither release has a say in it.
  static #keepOurs(side: Tree, ours: Tree) {
    for (const file of [...side.keys()]) if (LibSource.isKept(file)) side.delete(file);
    for (const [file, entry] of ours) if (LibSource.isKept(file)) side.set(file, entry);
  }

  //* A workspace's `.gitignore` can name a file the library ships (`akan.*.json` does), which is then on disk and in no
  //* commit: git would take it for one the app removed.
  async #takeIgnored({ ours, base, theirs }: Sides): Promise<IgnoredFile[]> {
    const shipped = [...new Set([...base.keys(), ...theirs.keys()])].filter(
      (file) => !ours.has(file) && !LibSource.isKept(file),
    );
    if (!shipped.length) return [];
    const stdin = shipped.map((file) => `${this.#folder}${file}\0`).join("");
    const listed = await pipedGit(["check-ignore", "-z", "--stdin"], {
      cwd: this.#top.cwdPath,
      stdin,
      answers: [0, 1],
    });
    const files = new TextDecoder()
      .decode(listed)
      .split("\0")
      .filter(Boolean)
      .map((file) => file.slice(this.#folder.length));
    return files.map((file) => {
      const taken = { file, before: base.get(file), after: theirs.get(file) };
      base.delete(file);
      theirs.delete(file);
      return taken;
    });
  }

  /** The hash `LibSource.computeHash` finds on a copy of the release that nobody edited. */
  async #hashOf(tree: string, files: Tree) {
    const isHashed = (file: string) => files.has(file) && LibSource.isHashed(file);
    const texts = await new GitRevision(this.#top.cwdPath).filesAt(tree, isHashed, []);
    const folder = `libs/${this.#lib.name}/`;
    const named = [...texts.keys()].map((file) => `${folder}${file}`).sort();
    return await LibSource.hashFiles(named, `${folder}${manifestFile}`, async (file) => {
      return texts.get(file.slice(folder.length)) ?? "";
    });
  }

  async #mergeManifest({ ours, base, theirs }: Sides, stamp: LibSourceStamp) {
    const root = await this.#lib.workspace.getPackageJson();
    const read = async (side: Tree) =>
      JSON.parse(await this.#git(["cat-file", "blob", blobOf(side.get(manifestFile) ?? "")])) as PackageJson;
    const manifests = { ours: await read(ours), base: await read(base), theirs: await read(theirs) };
    const merge = new LibManifestMerge((dep) => root.dependencies?.[dep] ?? root.devDependencies?.[dep]);
    const merged = merge.merge(manifests, stamp);
    const [mode = "100644"] = (ours.get(manifestFile) ?? "").split(" ");
    const write = async (manifest: PackageJson) => {
      const args = ["hash-object", "-w", "--no-filters", "--stdin"];
      const stdin = JsonFormatter.stringify(manifest, manifestFile);
      return `${mode} ${new TextDecoder().decode(await pipedGit(args, { cwd: this.#top.cwdPath, stdin })).trim()}`;
    };
    base.set(manifestFile, merged.hasConflict ? await write(merged.base) : (ours.get(manifestFile) ?? ""));
    theirs.set(manifestFile, await write(merged.merged));
    const [mine, next] = [manifests.ours, merged.merged].map((manifest) =>
      JSON.stringify(LibManifestMerge.withoutStamp(manifest)),
    );
    const listed = new Set(packagesOf(merged.merged));
    const dropped = packagesOf(manifests.base).filter((dep) => !listed.has(dep));
    return { manifest: merged.merged, dropped, isStampAlone: mine === next };
  }

  //* Git takes an ignored file for one it may overwrite, and an ignored folder for one it may remove.
  async #refuseStrays({ ours, theirs }: Sides) {
    const nameOf = (file: string) => (process.platform === "linux" ? file : file.toLowerCase());
    const tracked = new Set([...ours.keys()].map(nameOf));
    const root = path.join(this.#top.cwdPath, this.#folder);
    const strays = new Set<string>();
    const look = async (file: string): Promise<void> => {
      const entry = await lstat(path.join(root, file)).catch(() => null);
      if (entry?.isDirectory()) for (const name of await readdir(path.join(root, file))) await look(`${file}/${name}`);
      else if (entry && !tracked.has(nameOf(file))) strays.add(file);
    };
    for (const file of theirs.keys()) {
      if (ours.has(file) || LibSource.isKept(file)) continue;
      const parents = file.split("/").map((_, idx, parts) => parts.slice(0, idx).join("/"));
      for (const parent of parents.filter(Boolean))
        if ((await lstat(path.join(root, parent)).catch(() => null))?.isFile()) await look(parent);
      await look(file);
    }
    if (!strays.size) return;
    throw new CliError(
      "refused",
      `The new release has files where libs/${this.#lib.name} holds some that git ignores (${shownOf([...strays])}), and git would write over them. Move them away, then run this again. Nothing was changed.`,
    );
  }

  /** The tree `now` with the library's folder as `side` has it. */
  async #write(now: string, ours: Tree, side: Tree, scratch: string) {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, crypto.randomUUID()) };
    const gone = [...ours.keys()].filter((file) => !side.has(file));
    const stdin = [
      ...gone.map((file) => `0 ${"0".repeat(40)}\t${this.#folder}${file}\0`),
      ...[...side].map(([file, entry]) => `${entry}\t${this.#folder}${file}\0`),
    ].join("");
    await this.#top.spawn("git", ["read-tree", now], { env });
    await pipedGit(["update-index", "-z", "--index-info"], { cwd: this.#top.cwdPath, stdin, env });
    return (await this.#top.spawn("git", ["write-tree"], { env })).trim();
  }

  async #commit(tree: string, message: string, parent?: string) {
    const args = ["commit-tree", ...(parent ? ["-p", parent] : []), "-m", message, tree];
    return (await this.#git(args, LibUpdate.#author)).trim();
  }

  async #pick(commit: string) {
    const { place: mark, content } = await this.#runningMark();
    await writeFile(mark, content);
    try {
      await this.#git(
        [...LibUpdate.#mergeConfig, "cherry-pick", "--no-commit", "-X", "ignore-cr-at-eol", commit],
        LibUpdate.#author,
      );
    } catch (error) {
      if (!(error instanceof CommandExecutionError)) throw error;
      if ((await this.#unmerged()).size) return;
      const { workspace, name } = this.#lib;
      const left = (await workspace.tryChangedFiles([`libs/${name}`])) ?? [];
      const state = left.length
        ? `It stopped halfway; \`${LibUpdate.undoCommand(name)}\` goes back to your last commit.`
        : "Nothing was changed.";
      throw new CliError(
        "failed",
        `Git could not merge the update into libs/${name}. ${state}\n${error.stderr.trim()}`,
        {
          cause: error,
        },
      );
    } finally {
      await rm(mark, { force: true });
    }
  }

  async #unmerged() {
    const files = new Map<string, Set<string>>();
    for (const line of (await this.#git(["ls-files", "-u", "-z", "--full-name"])).split("\0")) {
      const [, stage, file] = /^\d{6} [0-9a-f]+ ([123])\t(.+)$/s.exec(line) ?? [];
      if (stage && file) files.set(file, (files.get(file) ?? new Set()).add(stage));
    }
    return files;
  }

  async #conflicts(release: string): Promise<LibUpdateConflict[]> {
    return await Promise.all(
      [...(await this.#unmerged())].map(async ([file, stages]) => {
        const reason = await this.#reasonOf(file, [...stages].sort().join(""), release);
        return { file: file.slice(this.#folder.length), ...(reason ? { reason } : {}) };
      }),
    );
  }

  async #reasonOf(file: string, stages: string, release: string) {
    if (stages === "12") return `changed here, dropped by ${release}; yours is still there`;
    if (stages === "13") return `removed here, changed by ${release}; the release's is there`;
    if (stages.length === 1) return `moved here and by ${release}`;
    const text = await Bun.file(path.join(this.#top.cwdPath, file))
      .text()
      .catch(() => "");
    return /^<{7}/m.test(text)
      ? undefined
      : `changed here and by ${release}, and no text to merge; yours is still there`;
  }

  async #writeIgnored(ignored: IgnoredFile[], release: string): Promise<LibUpdateConflict[]> {
    const conflicts: LibUpdateConflict[] = [];
    const read = async (entry: string | undefined) =>
      entry ? await pipedGit(["cat-file", "blob", blobOf(entry)], { cwd: this.#top.cwdPath, stdin: "" }) : null;
    for (const { file, before, after } of ignored) {
      if (before === after) continue;
      const place = path.join(this.#top.cwdPath, this.#folder, file);
      const [old, next] = [await read(before), await read(after)];
      const there = await Bun.file(place)
        .bytes()
        .catch(() => null);
      if (isSameFile(there, next)) continue;
      if (there && !isSameFile(there, old)) {
        if (next)
          conflicts.push({ file, reason: `git ignores it and yours is another; ${release}'s is not brought in` });
      } else if (next) await Bun.write(place, next);
      else await rm(place, { force: true });
    }
    return conflicts;
  }

  async #countSince(now: string, isStampAlone: boolean) {
    const args = ["--literal-pathspecs", "diff-index", "--cached", "--name-status", "--no-renames", "-z", now, "--"];
    const fields = (await this.#git([...args, this.#folder])).split("\0");
    const counts = { changed: 0, removed: 0 };
    for (let idx = 0; idx + 1 < fields.length; idx += 2) {
      const [status, file] = [fields[idx], fields[idx + 1]];
      if (status === "D") counts.removed += 1;
      else if (status !== "U" && !(isStampAlone && file === `${this.#folder}${manifestFile}`)) counts.changed += 1;
    }
    return counts;
  }
}
