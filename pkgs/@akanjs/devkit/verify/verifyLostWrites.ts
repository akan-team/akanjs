import { type LostWrite, LostWriteScanner } from "../quality/lostWriteScanner";
import { WorkspaceSourceFiles } from "../quality/workspaceSourceFiles";
import { VerifyComments } from "./verifyComments";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

/** Names a save that can lose a write, once a method that takes part in it changed since the last commit. */
export class VerifyLostWrites {
  /** `files` are the changed ones under `dir`, the folder of an app or a lib. */
  static async found(root: string, dir: string, files: string[]): Promise<VerifyDiagnostic[]> {
    const edited = files.filter((file) => LostWriteScanner.reads(file));
    if (!edited.length) return [];
    const changed = await VerifyComments.linesSince("HEAD", root, edited);
    if (!changed) return [];
    const workspaceFiles = new WorkspaceSourceFiles(root);
    const listed = (await workspaceFiles.collect([dir, "libs"])).filter((file) => LostWriteScanner.reads(file));
    const read = await Promise.all(listed.map((file) => workspaceFiles.read(file)));
    const isChanged = ({ file, line, lastLine }: LostWrite["methods"][number]) => {
      if (!changed.has(file)) return false;
      const lines = changed.get(file);
      return !lines || [...lines].some((one) => one >= line && one <= lastLine);
    };
    return new LostWriteScanner(read)
      .scan(read.filter(({ file }) => file.startsWith(`${dir}/`)))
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
