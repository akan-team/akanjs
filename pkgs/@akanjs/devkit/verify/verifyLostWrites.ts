import { DocumentModels } from "../quality/documentModels";
import { type LostWrite, LostWriteScanner } from "../quality/lostWriteScanner";
import type { SourceFileInfo } from "../quality/qualityScanner";
import { WorkspaceSourceFiles } from "../quality/workspaceSourceFiles";
import { VerifyComments } from "./verifyComments";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

/** Names a save that can lose a write, once a method that takes part in it changed since the last commit. */
export class VerifyLostWrites {
  /** `files` are the changed ones under `dir`, the folder of an app or a lib; `sources` may have read it already. */
  static async found(
    root: string,
    dir: string,
    files: string[],
    sources = new WorkspaceSourceFiles(root),
  ): Promise<VerifyDiagnostic[]> {
    const edited = files.filter((file) => LostWriteScanner.reads(file));
    if (!edited.length) return [];
    const changed = await VerifyComments.linesSince("HEAD", root, edited);
    if (!changed) return [];
    const listed = (await sources.collect([dir, "libs"])).filter((file) => LostWriteScanner.reads(file));
    const read = await Promise.all(listed.map((file) => sources.read(file)));
    const isChanged = ({ file, line, lastLine }: LostWrite["methods"][number]) => {
      if (!changed.has(file)) return false;
      const lines = changed.get(file);
      return !lines || [...lines].some((one) => one >= line && one <= lastLine);
    };
    const models = edited.flatMap((file) => {
      const module = DocumentModels.moduleOf(file);
      return module?.role === "document" ? module.name : [];
    });
    const isReached = ({ file, content }: SourceFileInfo) =>
      changed.has(file) ||
      models.some(
        (model) =>
          [`${model}Service`, `${model}Model`].some((field) => content.includes(field)) ||
          DocumentModels.moduleOf(file)?.name === model,
      );
    return new LostWriteScanner(read)
      .scan(read.filter((source) => source.file.startsWith(`${dir}/`) && isReached(source)))
      .filter(({ methods }) => methods.some(isChanged))
      .map(({ warning: { file, line, rule, severity, message, fix } }) => ({
        step: "lint",
        file: file ?? null,
        line: line ?? 0,
        col: 0,
        code: rule,
        severity,
        message,
        fix,
      }));
  }
}
