import path from "node:path";
import { GitRevision } from "./gitRevision";

export interface GitChange {
  code: string;
  file: string;
}

export interface GitSnapshot {
  changes: GitChange[];
  hashes: Map<string, string | null>;
}

export type ChangedTargetRoot = "apps" | "libs" | "pkgs";

export class GitStatus {
  static readonly argv = GitRevision.argv;

  static async changesIn(workspaceRoot: string): Promise<GitChange[] | null> {
    const git = new GitRevision(workspaceRoot);
    const prefix = await git.run(["rev-parse", "--show-prefix"]);
    if (prefix === null) return null;
    const status = await git.run(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    if (status === null) return null;
    return GitStatus.parse(status, prefix.trim());
  }

  static parse(status: string, prefix = ""): GitChange[] {
    const tokens = status.split("\0");
    const changes: GitChange[] = [];
    const add = (code: string, file: string) => {
      if (file.startsWith(prefix)) changes.push({ code, file: file.slice(prefix.length) });
    };
    for (let idx = 0; idx < tokens.length; idx++) {
      const token = tokens[idx] ?? "";
      if (token.length < 4) continue;
      const code = token.slice(0, 2);
      //? The path a rename or a copy came from is the next token. A rename takes the file from there.
      const from = code.includes("R") || code.includes("C") ? tokens[++idx] : undefined;
      if (from && code.includes("R")) add("D ", from);
      add(code, token.slice(3));
    }
    return changes;
  }

  static async snapshot(workspaceRoot: string): Promise<GitSnapshot> {
    const changes = (await GitStatus.changesIn(workspaceRoot)) ?? [];
    const hashes = new Map(
      await Promise.all(
        changes.map(async ({ file }) => [file, await GitStatus.#hashOf(path.join(workspaceRoot, file))] as const),
      ),
    );
    return { changes, hashes };
  }

  static changedBetween(before: GitSnapshot, after: GitSnapshot): GitChange[] {
    const changed = after.changes.filter(
      (change) => !before.hashes.has(change.file) || before.hashes.get(change.file) !== after.hashes.get(change.file),
    );
    const reverted = before.changes.filter((change) => !after.hashes.has(change.file));
    return [...changed, ...reverted];
  }

  static targetsOf(files: string[], root: ChangedTargetRoot): string[] {
    const names = files
      .filter((file) => file.startsWith(`${root}/`))
      .map((file) => {
        const [, first = "", second = ""] = file.split("/");
        return first.startsWith("@") && second ? `${first}/${second}` : first;
      })
      .filter(Boolean);
    return [...new Set(names)];
  }

  static async #hashOf(file: string): Promise<string | null> {
    try {
      return Bun.hash(await Bun.file(file).bytes()).toString(36);
    } catch {
      return null;
    }
  }
}
