import type { PublishedVersions } from "../npmRegistry";

export interface StableReleasePlan {
  version: string;
  sha: string;
  notes: string;
  tag: string;
}

interface StableReleaseTarget {
  version: string;
  line: number | null;
  published: PublishedVersions[];
}

export class StableRelease {
  static readonly notesFile = "release-notes.md";
  //? GitHub answers 422 to a release body past this length, after the packages are already published.
  static readonly notesLimit = 125_000;

  static isStable(version: string) {
    return /^\d+\.\d+\.\d+$/.test(version);
  }
  /** The earlier major a branch releases fixes for, as release/3.x does. */
  static lineOf(branch: string): number | null {
    const [, major] = /^release\/(\d+)\.x$/.exec(branch) ?? [];
    return major === undefined ? null : Number(major);
  }
  //? npm refuses a tag that reads as a version range, as v3 and 3.x do.
  static tagOf(line: number | null) {
    return line === null ? "latest" : `latest-${line}`;
  }
  static tagProblemOf({ version, line, published }: StableReleaseTarget): string | null {
    const latest = StableRelease.#highest(published.flatMap(({ tags }) => tags.latest ?? []));
    if (line === null) {
      if (!latest || Bun.semver.order(version, latest) >= 0) return null;
      const major = StableRelease.#majorOf(version);
      const elsewhere =
        major < StableRelease.#majorOf(latest)
          ? `: release it from release/${major}.x, which publishes under ${StableRelease.tagOf(major)}`
          : "";
      return `npm's latest is ${latest}, and every new install would go back to ${version}${elsewhere}`;
    }
    if (StableRelease.#majorOf(version) !== line) return `release/${line}.x releases ${line}.x versions only`;
    if (!latest || StableRelease.#majorOf(latest) <= line)
      return `npm's latest is ${latest ?? "not set"}, so ${line}.x is no earlier line: release it from main`;
    const reached = StableRelease.#highest(
      published
        .flatMap(({ versions }) => versions)
        .filter((other) => StableRelease.isStable(other) && StableRelease.#majorOf(other) === line),
    );
    if (!reached || Bun.semver.order(version, reached) >= 0) return null;
    return `npm has ${reached}, and ${StableRelease.tagOf(line)} would go back to ${version}`;
  }
  static #majorOf(version: string) {
    return Number(version.split(".")[0]);
  }
  static #highest(versions: string[]) {
    return versions.toSorted(Bun.semver.order).at(-1);
  }
  static notesOf(changelog: string, version: string): string | null {
    const lines = changelog.split(/\r?\n/);
    const start = lines.indexOf(`## ${version}`);
    if (start === -1) return null;
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => line.startsWith("## "));
    return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim() || null;
  }
}
