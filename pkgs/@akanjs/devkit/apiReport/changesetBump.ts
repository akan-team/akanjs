export type Bump = "major" | "minor" | "patch";

export class ChangesetBump {
  static readonly #rank: Record<Bump, number> = { patch: 0, minor: 1, major: 2 };
  static readonly #parts: Bump[] = ["major", "minor", "patch"];
  static readonly #entry = /^\s*(["']?)([^"'#:\s][^"'#:]*?)\1\s*:\s*(["']?)(major|minor|patch)\3\s*(?:#.*)?$/;

  static of(text: string, packageName: string): Bump | null {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^﻿/, ""))?.[1] ?? "";
    for (const line of frontmatter.split(/\r?\n/)) {
      const match = ChangesetBump.#entry.exec(line);
      if (match?.[2] === packageName) return match[4] as Bump;
    }
    return null;
  }

  //? A prerelease on either side answers null: a release pull request carries the versions `changeset version` wrote.
  static between(before: string, after: string): Bump | null {
    const [from, to] = [before, after].map((version) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number));
    if (!from || !to) return null;
    const moved = from.findIndex((part, idx) => part !== to[idx]);
    if (moved === -1 || (to[moved] ?? 0) < (from[moved] ?? 0)) return null;
    return ChangesetBump.#parts[moved] ?? null;
  }

  static atLeast(bump: Bump | null, floor: Bump) {
    return bump !== null && ChangesetBump.#rank[bump] >= ChangesetBump.#rank[floor];
  }
}
