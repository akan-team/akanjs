import type { LibExecutor } from "../executors";
import { FileSys } from "../util/fileSys";
import { listIgnoredFiles } from "../util/ignoredFiles";
import { compareSemver } from "../util/semver";
import type { PackageJson } from "./types";

export interface LibSourceStamp {
  /** Where the copy came from: a git remote URL, or `akanjs` for the published package. */
  origin: string;
  /** The origin's commit id, or the package version when the origin is a registry. */
  sha: string;
  /** The akanjs release that commit is; absent for a default branch, and in a stamp written before 4.0.1. */
  version?: string;
  /** Content hash of the library as installed, so a later edit is detectable without the origin. */
  hash: string;
  syncedAt: string;
}

export type LibSourceOrigin = Pick<LibSourceStamp, "origin" | "sha" | "version">;

export type LibDrift = "clean" | "drifted" | "unstamped";

export interface LibStatus {
  lib: string;
  drift: LibDrift;
  stamp: LibSourceStamp | null;
  hash: string;
  /** The installed akanjs, when the library is of an older release. */
  behind?: string;
}

// In package.json, not a file of its own: every akan manifest write spreads the existing object, so the key survives.
export class LibSource {
  static readonly manifestKey = "akan";
  // `env/` holds the installing workspace's per-deployment values, so an env edit is not drift.
  static readonly unhashedDirs = ["env"];
  //? It records the code the hash already covers, and whether git keeps it is up to a workspace's `.gitignore`.
  static readonly #baselineFile = "akan.baseline.json";

  #lib: LibExecutor;
  constructor(lib: LibExecutor) {
    this.#lib = lib;
  }

  get #prefix() {
    return `libs/${this.#lib.name}/`;
  }

  static unstamped(manifestContent: string) {
    const manifest = JSON.parse(manifestContent) as PackageJson;
    delete manifest[LibSource.manifestKey];
    return JSON.stringify(manifest);
  }

  //* `akan sync` writes the root's versions into a library's manifest: a package more or less is an edit, its version is
  //* none.
  static unversioned(manifestContent: string) {
    const { dependencies, devDependencies, ...rest } = JSON.parse(LibSource.unstamped(manifestContent)) as PackageJson;
    return JSON.stringify([rest, ...[dependencies, devDependencies].map((deps) => Object.keys(deps ?? {}).sort())]);
  }

  static isKept(relative: string) {
    return LibSource.unhashedDirs.includes(relative.split("/")[0] ?? "");
  }

  static isHashed(relative: string) {
    return !LibSource.isKept(relative) && relative !== LibSource.#baselineFile;
  }

  //? Git writes a text file with CRLF on Windows, and a copy nobody edited has to hash the same there.
  static asCommitted(content: string) {
    return content.includes("\r\n") && !content.includes("\0") ? content.replaceAll("\r\n", "\n") : content;
  }

  //* `package.json` cannot hash the stamp it carries, so the key comes off before hashing.
  static async hashFiles(
    files: string[],
    manifestFile: string,
    read: (file: string) => Promise<string>,
    textOf = LibSource.asCommitted,
    manifestOf = LibSource.unversioned,
  ) {
    const hasher = new Bun.CryptoHasher("sha256");
    for (const file of files) {
      const content = await read(file);
      hasher.update(file);
      hasher.update("\0");
      hasher.update(file === manifestFile ? manifestOf(content) : textOf(content));
      hasher.update("\0");
    }
    return hasher.digest("hex").slice(0, 32);
  }

  // Untracked files count: a freshly copied library is not committed yet. Outside a git repository, walk the folder
  // with the workspace's `.gitignore` rules so the stamped hash still matches once `git init` runs.
  async ownFiles() {
    const dir = `libs/${this.#lib.name}`;
    const listed =
      (await this.#lib.workspace.tryListGitFiles([dir])) ??
      (await listIgnoredFiles(this.#lib.workspace.workspaceRoot, dir));
    //? Git still lists a file that was deleted and not committed.
    const isThere = await Promise.all(listed.map((file) => FileSys.entryExists(this.#lib.workspace.getPath(file))));
    return listed.filter((file, idx) => isThere[idx] && !LibSource.isKept(file.slice(this.#prefix.length)));
  }

  async computeHash({
    textOf = LibSource.asCommitted,
    isHashed = LibSource.isHashed,
    manifestOf = LibSource.unversioned,
  } = {}) {
    const files = (await this.ownFiles()).filter((file) => isHashed(file.slice(this.#prefix.length)));
    const read = async (file: string) => await this.#lib.workspace.readFile(file);
    return await LibSource.hashFiles(files, `${this.#prefix}package.json`, read, textOf, manifestOf);
  }

  async #isAsStamped(stamp: LibSourceStamp, hash: string) {
    if (stamp.hash === hash) return true;
    if (stamp.version) return false;
    //? Before 4.0.1 a stamp was the hash of the files as they lay on disk: CRLF, a baseline git kept and the packages'
    //? versions included.
    const asTheyLay = (content: string) => content;
    const everyFile = () => true;
    const manifestOf = LibSource.unstamped;
    const older = await Promise.all([
      this.computeHash({ textOf: asTheyLay, manifestOf }),
      this.computeHash({ textOf: asTheyLay, isHashed: everyFile, manifestOf }),
      this.computeHash({ isHashed: everyFile, manifestOf }),
      this.computeHash({ manifestOf }),
    ]);
    return older.includes(stamp.hash);
  }

  async read(): Promise<LibSourceStamp | null> {
    const manifest = await this.#lib.getPackageJson();
    const akan = manifest[LibSource.manifestKey] as { source?: LibSourceStamp } | undefined;
    return akan?.source ?? null;
  }

  static stampOf({ origin, sha, version }: LibSourceOrigin, hash: string): LibSourceStamp {
    return { origin, sha, ...(version ? { version } : {}), hash, syncedAt: new Date().toISOString() };
  }

  async write(source: LibSourceOrigin) {
    const [manifest, hash] = await Promise.all([this.#lib.getPackageJson({ refresh: true }), this.computeHash()]);
    const akan = (manifest[LibSource.manifestKey] ?? {}) as Record<string, unknown>;
    const stamp = LibSource.stampOf(source, hash);
    await this.#lib.setPackageJson({ ...manifest, [LibSource.manifestKey]: { ...akan, source: stamp } });
    return stamp;
  }

  //? A commit id of twelve characters is of a CLI before 4.0.1, which stamped no version.
  static #isOlder({ version, sha }: LibSourceStamp, akan: string) {
    return version ? compareSemver(akan, version) > 0 : /^[0-9a-f]{12}$/.test(sha);
  }

  async status(installedAkan?: string): Promise<LibStatus> {
    const [stamp, hash] = await Promise.all([this.read(), this.computeHash()]);
    const drift = !stamp ? "unstamped" : (await this.#isAsStamped(stamp, hash)) ? "clean" : "drifted";
    const isBehind = !!installedAkan && !!stamp && LibSource.#isOlder(stamp, installedAkan);
    return { lib: this.#lib.name, drift, stamp, hash, ...(isBehind ? { behind: installedAkan } : {}) };
  }
}

const shortShaOf = (sha: string) => (/^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 12) : sha);

export function formatLibStatuses(statuses: LibStatus[]) {
  const marks = { clean: "clean    ", drifted: "DRIFTED  ", unstamped: "unstamped" } as const;
  const sections = [
    "Akan Library Source Status",
    "",
    ...statuses.map((status) => {
      const { stamp, behind } = status;
      const origin = stamp ? `${stamp.origin}@${shortShaOf(stamp.sha)}` : "no akan.source in package.json";
      const release = stamp?.version ? `  ${stamp.version}` : "";
      const late = behind ? `, behind akanjs ${behind}: akan update-library ${status.lib}` : "";
      return `  ${marks[status.drift]} libs/${status.lib}  ${origin}${release}${late}`;
    }),
    "",
    `drifted: ${statuses.filter((status) => status.drift === "drifted").length} / ${statuses.length}`,
  ];
  return sections.join("\n");
}
