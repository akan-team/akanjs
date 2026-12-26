import { appendFile } from "node:fs/promises";
import path from "node:path";
import { Executor, type WorkspaceExecutor } from "../executors";
import { CliError } from "../util/cliError";
import { pipedGit } from "./pipedGit";

export interface LibRelease {
  /** The release's commit id. */
  sha: string;
  /** The akanjs version whose tag names that commit, when one does. */
  version?: string;
}

/** The releases of the repository the shared libraries come from, and the trees of a library in two of them. */
export class LibReleases {
  static readonly #fullId = /^[0-9a-f]{40}$/;
  static readonly #shortId = /^[0-9a-f]{7,40}$/;
  //? A git hook hands these to what it starts, and with them the throwaway clone would fetch into the app's repository.
  static readonly #repositoryEnv = [
    ..."GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_PREFIX GIT_OBJECT_DIRECTORY".split(" "),
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  ];

  readonly #workspace: WorkspaceExecutor;
  readonly #repository: string;
  #tags: Promise<Map<string, string>> | null = null;

  constructor(workspace: WorkspaceExecutor, repository: string) {
    this.#workspace = workspace;
    this.#repository = repository;
  }

  static labelOf({ sha, version }: LibRelease) {
    return version ?? sha.slice(0, 12);
  }

  async named(version: string): Promise<LibRelease | null> {
    const sha = (await this.#listTags()).get(version);
    return sha ? { sha, version } : null;
  }

  //? A stamp written before 4.0.2 keeps 12 characters of the commit, and a fetch needs all of them.
  async stamped(stamp: { sha: string; version?: string }): Promise<LibRelease | null> {
    if (LibReleases.#fullId.test(stamp.sha) && stamp.version) return { sha: stamp.sha, version: stamp.version };
    if (!LibReleases.#shortId.test(stamp.sha)) return await this.named(stamp.sha);
    const tagged = [...(await this.#listTags())].filter(([, sha]) => sha.startsWith(stamp.sha));
    const [version, sha] = tagged.find(([version]) => !version.includes("-")) ?? tagged[0] ?? [];
    if (sha) return { sha, version };
    return LibReleases.#fullId.test(stamp.sha) ? { sha: stamp.sha } : null;
  }

  /** The library's tree in each release, its objects in the workspace's own repository. */
  async bringTrees(libName: string, releases: LibRelease[], scratch: string) {
    const env = this.#ownEnv();
    const clone = new Executor("releases", path.join(scratch, "releases.git"));
    const git = async (args: string[]) => await clone.spawn("git", args, { env });
    await this.#workspace.spawn("git", ["init", "--quiet", "--bare", clone.cwdPath], { env });
    //? What the app already holds is not fetched: an unedited copy has all but a few of a library's 80 MB.
    const objects = (await this.#workspace.spawn("git", ["rev-parse", "--git-path", "objects"])).trim();
    await appendFile(
      path.join(clone.cwdPath, "objects/info/alternates"),
      `${path.resolve(this.#workspace.workspaceRoot, objects).split(path.sep).join("/")}\n`,
    );
    await git(["remote", "add", "origin", this.#repository]);
    const wanted = releases.map(
      ({ sha, version }, idx) => `${version ? `refs/tags/v${version}` : sha}:refs/akan/release-${idx}`,
    );
    await git(["fetch", "--quiet", "--no-tags", "--depth", "1", "--filter=blob:none", "origin", ...wanted]);
    const trees: string[] = [];
    for (const [idx, release] of releases.entries()) {
      const libs = new Map<string, string>();
      for (const line of (await git(["ls-tree", `refs/akan/release-${idx}`, "libs/"])).split("\n")) {
        const [, tree, name] = /^\d+ tree ([0-9a-f]+)\tlibs\/(.+)$/.exec(line) ?? [];
        if (tree && name) libs.set(name, tree);
      }
      const tree = libs.get(libName);
      if (!tree)
        throw new CliError(
          "refused",
          `Akan.js ${LibReleases.labelOf(release)} has no library ${JSON.stringify(libName)}; it has ${[...libs.keys()].join(" and ") || "none"}.`,
        );
      trees.push(tree);
    }
    const pack = await pipedGit(["pack-objects", "--revs", "--local", "--quiet", "--stdout"], {
      cwd: clone.cwdPath,
      stdin: trees.map((tree) => `${tree}\n`).join(""),
      env,
    });
    await pipedGit(["unpack-objects", "-q"], { cwd: this.#workspace.workspaceRoot, stdin: new Blob([pack]) });
    return trees;
  }

  async #listTags() {
    this.#tags ??= this.#workspace
      .spawn("git", ["ls-remote", "--tags", this.#repository], { env: this.#ownEnv() })
      .then((listed) => {
        const tags = new Map<string, string>();
        for (const line of listed.split("\n")) {
          const [, sha, version] = /^([0-9a-f]{40})\trefs\/tags\/v([^\s^]+)(?:\^\{\})?$/.exec(line) ?? [];
          if (sha && version) tags.set(version, sha);
        }
        return tags;
      });
    return await this.#tags;
  }

  #ownEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    for (const name of LibReleases.#repositoryEnv) delete env[name];
    return env;
  }
}
