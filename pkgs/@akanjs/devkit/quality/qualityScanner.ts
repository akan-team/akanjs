import path from "node:path";
import type { ts } from "../util/typescript";
import { LayoutCheck } from "../workspace/layoutCheck";
import { ModuleLayout } from "../workspace/moduleLayout";
import { AbstractDoc } from "./abstractDoc";
import { CommentDensityScanner } from "./commentDensityScanner";
import { ComponentFileScanner } from "./componentFileScanner";
import { ConventionFileScanner } from "./conventionFileScanner";
import { DeprecatedCommentScanner } from "./deprecatedCommentScanner";
import { DuplicateExportScanner } from "./duplicateExportScanner";
import { FileHygieneScanner } from "./fileHygieneScanner";
import { FormSetterScanner } from "./formSetterScanner";
import { KindBranchScanner } from "./kindBranchScanner";
import { ListEqualScanner } from "./listEqualScanner";
import { LostWriteScanner } from "./lostWriteScanner";
import { MaintainabilityExceptionScanner } from "./maintainabilityExceptionScanner";
import { QualityRules, type QualityScope } from "./qualityRules";
import { fileWarning, formatSsrBalance, type SsrBalanceEntry, SsrScanner } from "./ssrScanner";
import { TestOnlyExportScanner } from "./testOnlyExportScanner";
import { WorkspaceSourceFiles } from "./workspaceSourceFiles";

type QualitySeverity = "warning";

export interface QualityWarning {
  rule: string;
  scope: QualityScope;
  severity: QualitySeverity;
  message: string;
  file?: string;
  line?: number;
  locations?: Array<{ file: string; line: number }>;
  fix?: string;
}

export interface QualityScanResult {
  workspaceRoot: string;
  scannedFiles: number;
  warnings: QualityWarning[];
  ssrBalance: SsrBalanceEntry[];
  suggestedRules: string[];
}

export interface SourceFileInfo {
  file: string;
  absolutePath: string;
  content: string;
  sourceFile: ts.SourceFile;
}

const compareWarnings = (a: QualityWarning, b: QualityWarning) => {
  return (
    a.scope.localeCompare(b.scope) ||
    (a.file ?? "").localeCompare(b.file ?? "") ||
    (a.line ?? 0) - (b.line ?? 0) ||
    a.rule.localeCompare(b.rule)
  );
};

const withFixes = (warnings: QualityWarning[]) =>
  warnings
    .map((warning) => ({ ...warning, fix: warning.fix ?? QualityRules.fixOf(warning.rule) }))
    .sort(compareWarnings);

export class AkanQualityScanner {
  async scan(workspaceRoot: string): Promise<QualityScanResult> {
    const workspaceFiles = new WorkspaceSourceFiles(workspaceRoot);
    const targetFiles = (await workspaceFiles.collect()).filter((file) => !AbstractDoc.isAbstractPath(file));
    const sourceFiles = await Promise.all(targetFiles.map((file) => workspaceFiles.read(file)));
    const ssr = new SsrScanner().scan(sourceFiles);
    const warnings = [
      ...new DuplicateExportScanner().scan(sourceFiles),
      ...new TestOnlyExportScanner().scan(sourceFiles),
      ...new KindBranchScanner().scan(sourceFiles),
      ...new FileHygieneScanner().scan(sourceFiles),
      ...new ComponentFileScanner().scan(sourceFiles),
      ...new ConventionFileScanner().scan(sourceFiles),
      ...(await this.#scanLayout(workspaceRoot)),
      ...new FormSetterScanner().scan(sourceFiles),
      ...new LostWriteScanner(sourceFiles).scan(sourceFiles).map(({ warning }) => warning),
      ...new ListEqualScanner(sourceFiles).scan(sourceFiles).map(({ warning }) => warning),
      ...new CommentDensityScanner().scan(sourceFiles),
      ...new DeprecatedCommentScanner().scan(sourceFiles),
      ...(await new MaintainabilityExceptionScanner().scan(workspaceRoot)),
      ...ssr.warnings,
    ];

    return {
      workspaceRoot,
      scannedFiles: sourceFiles.length,
      warnings: withFixes(warnings),
      ssrBalance: ssr.balance,
      suggestedRules: QualityRules.suggested,
    };
  }

  //? An SSR rule reads the file, its module folder and the signals its fetch calls name, which sit in its own app or
  //? lib or under libs/, so no other file can change a warning on a file under `dirs`.
  async scanSsr(workspaceRoot: string, dirs: string[]): Promise<QualityWarning[]> {
    const workspaceFiles = new WorkspaceSourceFiles(workspaceRoot);
    const read = (file: string) =>
      !AbstractDoc.isAbstractPath(file) &&
      (dirs.some((dir) => file.startsWith(`${dir}/`)) || /^libs\/[^/]+\/lib\/.+\.signal\.ts$/.test(file));
    const files = (await workspaceFiles.collect([...dirs, "libs"])).filter(read);
    const { warnings } = new SsrScanner().scan(await Promise.all(files.map((file) => workspaceFiles.read(file))));
    return withFixes(warnings);
  }

  async #scanLayout(workspaceRoot: string): Promise<QualityWarning[]> {
    const systems = await Promise.all(
      (["app", "lib"] as const).map(async (type) => {
        const { dirs } = await ModuleLayout.entriesOf(path.join(workspaceRoot, `${type}s`));
        return dirs.map((name) => ({ type, name, root: path.join(workspaceRoot, `${type}s`, name) }));
      }),
    );
    const violations = await Promise.all(systems.flat().map((sys) => LayoutCheck.run(sys)));
    return violations
      .flat()
      .map(({ path: entry, rule, hint }) => fileWarning(rule, "layout", entry, `${entry}: ${hint}`));
  }
}

export const formatQualityScanResult = (result: QualityScanResult) => {
  const sections = [
    "Akan Code Quality Scan",
    `workspace: ${result.workspaceRoot}`,
    `scanned files: ${result.scannedFiles}`,
    `warnings: ${result.warnings.length}`,
    "",
    "Warnings:",
    "",
    ...formatQualityWarnings(result.warnings),
    "",
    "SSR balance (component files, JSX elements rendered per side):",
    "",
    ...formatSsrBalance(result.ssrBalance),
    "",
    "Suggested quality rules:",
    "",
    ...result.suggestedRules.map((rule) => `  - ${rule}`),
  ];
  return sections.join("\n");
};

export const formatSsrScanResult = (result: QualityScanResult) => {
  const sections = [
    "Akan SSR Balance Scan",
    `workspace: ${result.workspaceRoot}`,
    `scanned files: ${result.scannedFiles}`,
    `ssr warnings: ${result.warnings.length}`,
    "",
    "Server render share (component files, JSX elements rendered per side):",
    "",
    ...formatSsrBalance(result.ssrBalance),
    "",
    "Warnings:",
    "",
    ...formatQualityWarnings(result.warnings),
  ];
  return sections.join("\n");
};

export const formatQualityWarnings = (warnings: QualityWarning[]) => {
  if (warnings.length === 0) return ["No warnings found."];
  return warnings.flatMap((warning) => {
    const location = formatQualityLocation(warning.file, warning.line);
    const lines = [`${location} - warning ${warning.rule}: ${warning.message}`];
    if (warning.locations?.length) {
      lines.push(
        ...warning.locations.map(({ file, line }) => `  note: related location ${formatQualityLocation(file, line)}`),
      );
    }
    if (warning.fix) lines.push(`  fix: ${warning.fix}`);
    return lines;
  });
};

const formatQualityLocation = (file: string | undefined, line: number | undefined) => {
  return `${file ?? "<global>"}:${line ?? 1}:1`;
};
