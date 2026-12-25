import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Executor } from "../executors";
import { LibSource } from "../workspace/libSource";

/** A file's mode and blob as git lists them: `100644 <sha>`. A tree without the file has none. */
export type FileVersion = string | undefined;

export interface FileChange {
  before: FileVersion;
  after: FileVersion;
}

/** The files of a repository as git's own lists give them: NUL-separated, since any other form quotes a name. */
export class SubspaceFiles {
  static readonly #listed = /^(\d{6}) (?:blob |commit )?([0-9a-f]+)(?: \d)?\t(.+)$/s;
  static readonly #changed = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) /;

  static async of(repo: Executor, revision: string) {
    return SubspaceFiles.#parse(await repo.spawn("git", ["ls-tree", "-r", "-z", "--full-tree", revision]));
  }

  static async staged(repo: Executor) {
    return SubspaceFiles.#parse(await repo.spawn("git", ["ls-files", "-s", "-z"]));
  }

  /** Digest of everything `revision` holds beside the root file `except`. */
  static async digest(repo: Executor, revision: string, { except }: { except: string }) {
    const listing = await repo.spawn("git", ["ls-tree", "-z", "--full-tree", revision]);
    const entries = listing.split("\0").filter((entry) => entry && !entry.endsWith(`\t${except}`));
    return new Bun.CryptoHasher("sha256").update(entries.join("\0")).digest("hex");
  }

  // A push writes the `akan.source` stamp into every library manifest, so one is compared without that key.
  static async differByStampAlone(repo: Executor, file: string, left: string, right: string) {
    if (!/^libs\/[^/]+\/package\.json$/.test(file)) return false;
    const contents = await Promise.all(
      [left, right].map(async (revision) => await repo.spawn("git", ["show", `${revision}:${file}`]).catch(() => "")),
    );
    if (contents.some((content) => !content)) return false;
    const [ours, theirs] = contents.map((content) => {
      try {
        return LibSource.unstamped(content);
      } catch {
        return content;
      }
    });
    return ours === theirs;
  }

  static #parse(listing: string) {
    const files = new Map<string, string>();
    for (const entry of listing.split("\0")) {
      const [, mode, blob, file] = SubspaceFiles.#listed.exec(entry) ?? [];
      if (mode && blob && file) files.set(file, `${mode} ${blob}`);
    }
    return files;
  }

  /** Every version the commits of `range` gave each file, newest first. */
  static async versions(repo: Executor, range: string, { firstParent = false }: { firstParent?: boolean } = {}) {
    const log = await repo.spawn("git", [
      "log",
      "--no-show-signature",
      "--format=%H",
      "--raw",
      "-z",
      "-m",
      "--no-abbrev",
      "--no-renames",
      ...(firstParent ? ["--first-parent"] : []),
      range,
      "--",
    ]);
    const versions = new Map<string, { commit: string; version: FileVersion }[]>();
    const tokens = log.split("\0");
    let commit = "";
    for (let idx = 0; idx < tokens.length; idx += 1) {
      const token = (tokens[idx] ?? "").trimStart();
      const [, mode, blob] = SubspaceFiles.#changed.exec(token) ?? [];
      if (!mode) {
        if (token) commit = token;
        continue;
      }
      idx += 1;
      const file = tokens[idx] ?? "";
      const version = mode === "000000" ? undefined : `${mode} ${blob}`;
      const known = versions.get(file) ?? [];
      known.push({ commit, version });
      versions.set(file, known);
    }
    return versions;
  }

  /** Whether `git apply --3way` can bring `after` over a file that is no longer `before` here. */
  static canMerge(mine: FileVersion, { before, after }: FileChange) {
    if (mine === before) return true;
    return [mine, after, before ?? after].every((version) => version?.startsWith("100"));
  }

  /** True when `mine` already has everything `change` did: merging the change into it would leave it as it is. */
  static async has(repo: Executor, mine: FileVersion, { before, after }: FileChange) {
    if (mine === after) return true;
    if (!mine || !before || !after) return false;
    const versions = [mine, before, after].map((version) => version.split(" ") as [string, string]);
    const [mode, modeBefore, modeAfter] = versions.map(([value]) => value);
    if (versions.some(([value]) => !value.startsWith("100"))) return false;
    if (modeBefore !== modeAfter && mode !== modeAfter) return false;
    const dir = await mkdtemp(path.join(tmpdir(), "akan-subspace-merge-"));
    try {
      const [ours = "", base = "", theirs = ""] = await Promise.all(
        versions.map(async ([, blob], idx) => await SubspaceFiles.#writeBlob(repo, blob, path.join(dir, String(idx)))),
      );
      const kept = await Bun.file(ours).bytes();
      const merge = Bun.spawn(["git", "merge-file", "-q", ours, base, theirs], { stdout: "ignore", stderr: "ignore" });
      return (await merge.exited) === 0 && Buffer.from(kept).equals(await Bun.file(ours).bytes());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  static async #writeBlob(repo: Executor, blob: string, file: string) {
    //? Read as bytes: `Executor.spawn` answers text, and a file need not be UTF-8.
    const reading = Bun.spawn(["git", "cat-file", "blob", blob], { cwd: repo.cwdPath, stderr: "pipe" });
    const [content, problem, code] = await Promise.all([
      new Response(reading.stdout).bytes(),
      new Response(reading.stderr).text(),
      reading.exited,
    ]);
    if (code !== 0) throw new Error(`git cat-file blob ${blob} failed in ${repo.cwdPath}: ${problem.trim()}`);
    await Bun.write(file, content);
    return file;
  }
}
