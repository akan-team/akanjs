import { readdir, realpath, rmdir } from "node:fs/promises";
import path from "node:path";
import type { Workspace } from "@akanjs/devkit/command";
import { LibExecutor } from "@akanjs/devkit/executors";
import { FileSys } from "@akanjs/devkit/util/fileSys";
import { listIgnoredFiles } from "@akanjs/devkit/util/ignoredFiles";
import { LibSource, type LibSourceStamp } from "@akanjs/devkit/workspace/libSource";

export interface LeftFiles {
  removed: string[];
  edited: string[];
  /** In no copy of the library this command could look at: the owner's own, or left by a copy without a stamp. */
  unknown: string[];
}

/** The files an installed library holds that the release about to be copied over it has no more. */
export class OutgrownFiles {
  static readonly #perCall = 100;
  readonly #workspace: Workspace;
  readonly #folder: string;
  readonly #clone: string;

  constructor(workspace: Workspace, libName: string, clone: string) {
    this.#workspace = workspace;
    this.#folder = `libs/${libName}/`;
    this.#clone = clone;
  }

  static async of(workspace: Workspace, libName: string, { dir, sha }: { dir: string; sha: string }) {
    const none: LeftFiles = { removed: [], edited: [], unknown: [] };
    if (!(await workspace.exists(`libs/${libName}/package.json`))) return none;
    const stamp = await new LibSource(LibExecutor.from(workspace, libName)).read();
    if (stamp?.sha === sha) return none;
    return await new OutgrownFiles(workspace, libName, dir).#list(stamp);
  }

  async #list(stamp: LibSourceStamp | null): Promise<LeftFiles> {
    const shipped = await this.#filesOf("HEAD");
    const isLeft = (file: string) => !shipped.has(file) && !this.#isOwnersFolder(file);
    const earlier = stamp && (await this.#earlierRelease(stamp));
    if (!earlier) return { removed: [], edited: [], unknown: (await this.#held()).filter(isLeft) };
    const gone: string[] = [];
    for (const file of [...earlier.keys()].filter(isLeft)) if (await this.#holds(file)) gone.push(file);
    const now = await this.#blobsOf(gone);
    const isEdited = (file: string, idx: number) => now[idx] !== earlier.get(file);
    return {
      removed: gone.filter((file, idx) => !isEdited(file, idx)),
      edited: gone.filter(isEdited),
      unknown: [],
    };
  }

  #isOwnersFolder(file: string) {
    return LibSource.unhashedDirs.includes(file.slice(this.#folder.length).split("/")[0] ?? "");
  }

  //? The stamp keeps 12 characters of a commit and a server hands one out by all 40, so the history comes, without files.
  async #earlierRelease({ origin, sha }: LibSourceStamp) {
    const commit = origin === "akanjs" ? `v${sha}` : sha;
    const isShallow = (await this.#git(["rev-parse", "--is-shallow-repository"])).trim() === "true";
    const fetch = ["fetch", "--quiet", "--tags", "--filter=tree:0", ...(isShallow ? ["--unshallow"] : [])];
    try {
      await this.#git([...fetch, "origin", "HEAD"]);
    } catch (error) {
      throw new Error(
        `The release ${this.#folder} came from could not be read, so nothing in it was changed. Run this again once the network is there.`,
        { cause: error },
      );
    }
    const isKnown = await this.#git(["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]).then(
      () => true,
      () => false,
    );
    return isKnown ? await this.#filesOf(commit) : null;
  }

  async #filesOf(commit: string) {
    const listed = await this.#git(["ls-tree", "-r", "-z", `${commit}^{commit}`, "--", this.#folder]);
    const files = new Map<string, string>();
    for (const line of listed.split("\0")) {
      const [, blob, file] = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line) ?? [];
      if (blob && file) files.set(file, blob);
    }
    return files;
  }

  //? A folder linked in from elsewhere holds files that this repository cannot bring back.
  async #holds(file: string) {
    const root = this.#workspace.workspaceRoot;
    if (!(await FileSys.fileExists(path.join(root, file)))) return false;
    const [library, folder] = await Promise.all(
      [this.#folder, path.dirname(file)].map((place) => realpath(path.join(root, place))),
    );
    return `${folder}${path.sep}`.startsWith(`${library}${path.sep}`);
  }

  async #held() {
    const root = this.#workspace.workspaceRoot;
    return (await this.#workspace.tryListGitFiles([this.#folder])) ?? (await listIgnoredFiles(root, this.#folder));
  }

  async #blobsOf(files: string[]) {
    const blobs: string[] = [];
    for (let at = 0; at < files.length; at += OutgrownFiles.#perCall) {
      const paths = files.slice(at, at + OutgrownFiles.#perCall);
      blobs.push(...(await this.#workspace.spawn("git", ["hash-object", "--", ...paths])).trim().split(/\s+/));
    }
    return blobs;
  }

  //? A git hook hands its `GIT_DIR` to what it starts, and `-C` does not win over that one.
  async #git(args: string[]) {
    return await this.#workspace.spawn("git", [`--git-dir=${this.#clone}/.git`, ...args]);
  }

  static async remove(workspace: Workspace, files: string[]) {
    for (const file of files) await workspace.remove(file);
    for (const dir of new Set(files.map((file) => path.dirname(file)))) await OutgrownFiles.#pruneEmpty(workspace, dir);
  }

  static async #pruneEmpty(workspace: Workspace, dir: string) {
    for (let at = dir; at.split("/").length > 2; at = path.dirname(at)) {
      const place = path.join(workspace.workspaceRoot, at);
      if ((await readdir(place).catch(() => ["unreadable"])).length) return;
      await rmdir(place);
    }
  }
}
