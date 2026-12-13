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
    for (let idx = 0; idx < tokens.length; idx++) {
      const token = tokens[idx] ?? "";
      if (token.length < 4) continue;
      const code = token.slice(0, 2);
      const file = token.slice(3);
      if (code.includes("R") || code.includes("C")) idx++;
      if (!file.startsWith(prefix)) continue;
      changes.push({ code, file: file.slice(prefix.length) });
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
