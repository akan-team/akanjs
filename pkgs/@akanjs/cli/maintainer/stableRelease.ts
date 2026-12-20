export interface StableReleasePlan {
  version: string;
  sha: string;
  notes: string;
}

export class StableRelease {
  static readonly notesFile = "release-notes.md";
  //? GitHub answers 422 to a release body past this length, after the packages are already published.
  static readonly notesLimit = 125_000;

  static isStable(version: string) {
    return /^\d+\.\d+\.\d+$/.test(version);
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
