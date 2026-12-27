import { DocumentModels } from "../quality/documentModels";
import { ListEqualScanner } from "../quality/listEqualScanner";
import { WorkspaceSourceFiles } from "../quality/workspaceSourceFiles";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

/** Names a filter that compares a whole list with one value, in a changed file or over a model whose fields changed. */
export class VerifyListEquals {
  /** `files` are the changed ones under `dir`, the folder of an app or a lib; `sources` may have read it already. */
  static async found(
    root: string,
    dir: string,
    files: string[],
    sources = new WorkspaceSourceFiles(root),
  ): Promise<VerifyDiagnostic[]> {
    const edited = files.filter((file) => ListEqualScanner.reads(file));
    if (!edited.length) return [];
    const redeclared = edited.flatMap((file) => {
      const module = DocumentModels.moduleOf(file);
      return module?.role === "constant" ? module.name : [];
    });
    const listed = (await sources.collect([dir, "libs"])).filter((file) => ListEqualScanner.reads(file));
    const read = await Promise.all(listed.map((file) => sources.read(file)));
    return new ListEqualScanner(read)
      .scan(read.filter(({ file }) => (redeclared.length ? file.startsWith(`${dir}/`) : edited.includes(file))))
      .filter(({ warning, model }) => edited.includes(warning.file) || redeclared.includes(model))
      .map(({ warning: { file, line, rule, severity, message, fix } }) => ({
        step: "lint",
        file,
        line: line ?? 0,
        col: 0,
        code: rule,
        severity,
        message,
        fix,
      }));
  }
}
