import type { AddedLines } from "./ChangedLines";
import type { LineRuns } from "./CoverageReport";

export interface TouchedFile {
  file: string;
  /** New code lines, moved ones left out. */
  added: number;
  run: number;
  missed: number[];
  isUnder: boolean;
}

/** How much of the code a change adds to a file a test has to run. */
export class CoverageFloor {
  static readonly share = 0.5;
  //? Below this a file passes whatever ran: a line for a failure no test can cause would turn a small fix red.
  static readonly fewestLines = 20;
  //? Of the lines added to a file. A move brings imports and a new class line along, and those are new.
  static readonly movedShare = 0.75;
  /** What the CI machine cannot run, and who does. The table counts these files, and the floor does not hold them. */
  static readonly elsewhere = [
    { files: /^pkgs\/@akanjs\/native\/packages\/cli\/src\/platforms\//, by: "Xcode, Gradle and the installers" },
    { files: /^pkgs\/@akanjs\/native\/packages\/desktop\/src\//, by: "the nightly desktop-e2e, in a native window" },
    { files: /^pkgs\/@akanjs\/native\/plugins\/[^/]+\/src\/web\.ts$/, by: "a browser" },
    { files: /^pkgs\/akanjs\/server\/hmr\/browser\//, by: "the nightly dev-registry-e2e, in a browser" },
    { files: /^pkgs\/@akanjs\/native\/plugins\/local-network\/src\/bonjour\.ts$/, by: "its own test, on a Mac" },
    { files: /^pkgs\/akanjs\/server\/serial\/comDevice\.ts$/, by: "the Test on Windows job" },
    { files: /^pkgs\/@akanjs\/vscode\//, by: "the editor" },
    { files: /^pkgs\/(?:@akanjs\/)?[^/]+\/build\.ts$/, by: "the Packed packages job" },
    {
      files: /^pkgs\/@akanjs\/devkit\/lint\/plugin\/rules\//,
      by: "akanLintRules.test.ts, in the process of `bun lint`",
    },
  ];

  static judge(file: string, { fresh, moved }: AddedLines, runs: LineRuns): TouchedFile {
    const code = fresh.filter((line) => runs.has(line));
    const missed = code.filter((line) => !runs.get(line));
    const movedCode = moved.filter((line) => runs.has(line)).length;
    const run = code.length - missed.length;
    const isHeld =
      code.length >= CoverageFloor.fewestLines &&
      movedCode < CoverageFloor.movedShare * (movedCode + code.length) &&
      !CoverageFloor.elsewhere.some(({ files }) => files.test(file));
    return { file, added: code.length, run, missed, isUnder: isHeld && run < CoverageFloor.share * code.length };
  }
}
