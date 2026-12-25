import { closeSync, fstatSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface CodeSnapshotGitRun {
  /** Runs the workspace's own git, with the person's configuration, instead of the store's. */
  workspace?: boolean;
  /** The workspace's object folder, for a command that reads: one that writes would touch the files in it. */
  objects?: string;
  stdin?: string | Uint8Array<ArrayBuffer>;
}

export type CodeSnapshotGit = (args: string[], run?: CodeSnapshotGitRun) => Promise<{ ok: boolean; stdout: string }>;

export interface CodeSnapshotSeedOptions {
  git: CodeSnapshotGit;
  workTree: string;
  indexFile: string;
  maxBytes: number;
}

interface IndexEntry {
  tag: string;
  mode: string;
  oid: string;
  file: string;
}

const converting = ["filter", "ident", "working-tree-encoding"];
//? The extension of a sparse index, with its length of zero. git writes trees when it expands one, also when it only reads.
const sparseIndexMark = "sdir\0\0\0\0";

/** Gives a new store the workspace's own index, so its first checkpoint reads only what differs from the last commit. */
export class CodeSnapshotSeed {
  /** The object folder the store now needs for committed files, or undefined when it starts empty instead. */
  static async plant(options: CodeSnapshotSeedOptions): Promise<string | undefined> {
    try {
      const objects = await CodeSnapshotSeed.#planted(options);
      if (objects) return objects;
    } catch {
      // A git folder that cannot be read costs the head start, not the checkpoint.
    }
    rmSync(options.indexFile, { force: true });
    return undefined;
  }

  static async #planted({ git, workTree, indexFile, maxBytes }: CodeSnapshotSeedOptions) {
    const asked = ["--show-object-format", "--show-prefix", "--git-path", "index", "--git-path", "objects"];
    const found = await git(["rev-parse", ...asked, "HEAD^{tree}"], { workspace: true });
    const [format, prefix, index = "", folder = "", tree = "", ...rest] = found.stdout.split("\n");
    if (!found.ok || format !== "sha1" || prefix || !tree || rest.join("")) return undefined;
    const objects = path.resolve(workTree, folder);
    if (!CodeSnapshotSeed.#copyIndex(path.resolve(workTree, index), indexFile)) return undefined;

    //? git ends here for a split index, whose other half stays in the workspace's git folder.
    const listed = await git(["ls-files", "-z", "-v", "-s"]);
    //? A name that is not UTF-8 cannot be handed back to git, so its entry could not be taken out.
    if (!listed.ok || listed.stdout.includes("\ufffd")) return undefined;
    const [ignored, staged] = await Promise.all([
      git(["ls-files", "-z", "-c", "-i", "--exclude-standard"]),
      git(["diff-index", "-z", "--cached", "--name-only", "--no-renames", tree], { objects }),
    ]);
    if (!ignored.ok || !staged.ok) return undefined;
    const entries = CodeSnapshotSeed.#entriesOf(listed.stdout);
    const [sizes, attributes] = await Promise.all([
      git(["cat-file", "--batch-check=%(objectsize)"], {
        objects,
        stdin: entries.map(({ oid }) => `${oid}\n`).join(""),
      }),
      git(["check-attr", "-z", "--stdin", ...converting], {
        workspace: true,
        stdin: entries.map(({ file }) => `${file}\0`).join(""),
      }),
    ]);
    if (!sizes.ok || !attributes.ok) return undefined;

    const others = new Set([ignored, staged].flatMap(({ stdout }) => stdout.split("\0")));
    for (const file of CodeSnapshotSeed.#convertedIn(attributes.stdout)) others.add(file);
    const sizeOf = sizes.stdout.split("\n");
    const isOwnBytes = ({ tag, mode, file }: IndexEntry, size: string | undefined) => {
      if (tag !== "H" || !mode.startsWith("100") || others.has(file) || /^\.(?:git|akan)\//.test(file)) return false;
      const stat = statSync(path.join(workTree, file), { throwIfNoEntry: false });
      return !!stat?.isFile() && stat.size <= maxBytes && String(stat.size) === size;
    };
    const unsure = entries.filter((entry, idx) => !isOwnBytes(entry, sizeOf[idx]));
    const stdin = unsure.map(({ file }) => `${file}\0`).join("");
    if (unsure.length && !(await git(["update-index", "-z", "--force-remove", "--stdin"], { stdin })).ok)
      return undefined;
    //? The index names the folders' trees as written. git 2.52 to 2.54 takes that for true where the store has none of them.
    return (await git(["write-tree", "--missing-ok", "--ignore-cache-tree"])).ok ? objects : undefined;
  }

  //? git trusts a file's times only when they are older than the index, so the copy must not look newer than the original.
  static #copyIndex(from: string, to: string) {
    const index = openSync(from, "r");
    try {
      const { atimeMs, mtimeMs } = fstatSync(index);
      const bytes = readFileSync(index);
      if (bytes.includes(sparseIndexMark)) return false;
      writeFileSync(to, bytes);
      utimesSync(to, atimeMs / 1000, Math.floor(mtimeMs) / 1000);
      return true;
    } finally {
      closeSync(index);
    }
  }

  static #entriesOf(listed: string): IndexEntry[] {
    return listed
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const tab = line.indexOf("\t");
        const [tag = "", mode = "", oid = ""] = line.slice(0, tab).split(" ");
        return { tag, mode, oid, file: line.slice(tab + 1) };
      });
  }

  //? A filter may keep a file's length; line endings cannot, so those show in the size.
  static #convertedIn(attributes: string) {
    const fields = attributes.split("\0");
    const converted: string[] = [];
    for (let at = 0; at + 2 < fields.length; at += 3)
      if (fields[at + 2] !== "unspecified" && fields[at + 2] !== "unset") converted.push(fields[at] ?? "");
    return converted;
  }
}
