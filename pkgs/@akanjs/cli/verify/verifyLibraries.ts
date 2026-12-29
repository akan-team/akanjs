import type { Workspace } from "@akanjs/devkit/command";
import { WorkspaceVersions } from "@akanjs/devkit/command/workspaceVersions";
import { LibExecutor } from "@akanjs/devkit/executors";
import { LibReleasedTree } from "@akanjs/devkit/library/libReleasedTree";
import type { AddedLines } from "@akanjs/devkit/verify/verifyComments";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import { LibSource } from "@akanjs/devkit/workspace/libSource";

export class VerifyLibraries {
  static readonly #file = /^libs\/([^/]+)\//;

  /** Whether the library is what its release installed, with no edit since. */
  static async isAsReleased(workspace: Workspace, name: string) {
    return (await new LibSource(LibExecutor.from(workspace, name)).status()).drift === "clean";
  }

  /** The lines this workspace wrote in the library since an update; null where nothing tells them from the release's. */
  static async ownLines(workspace: Workspace, name: string, files: string[]) {
    return await new LibReleasedTree(LibExecutor.from(workspace, name)).ownLines(files);
  }

  //* A warning may stand on a line of the release and come from an edit below it, so only a file with no edit is passed.
  static async ownWarnings(workspace: Workspace, name: string, diagnostics: VerifyDiagnostic[]) {
    const folder = `libs/${name}/`;
    const isShipped = (file: string | null) => file?.startsWith(folder) && !LibSource.isKept(file.slice(folder.length));
    const fileOf = ({ file, severity }: VerifyDiagnostic) => (severity === "warning" && isShipped(file) ? file : null);
    const files = [...new Set(diagnostics.flatMap((diagnostic) => fileOf(diagnostic) ?? []))];
    const own = await VerifyLibraries.ownLines(workspace, name, files);
    return diagnostics.filter((diagnostic) => own?.get(fileOf(diagnostic) ?? "")?.size !== 0);
  }

  //* A file with no lines here is one git does not track yet, so no release brought it.
  static #isOwn(own: AddedLines, { file, line }: VerifyDiagnostic) {
    const lines = own.get(file ?? "");
    return !lines || (line !== null && lines.has(line));
  }

  //* An older release calls what the installed akanjs may have dropped, which reads as a fault in code nobody here wrote.
  static async withUpdates(workspace: Workspace, diagnostics: VerifyDiagnostic[]): Promise<VerifyDiagnostic[]> {
    const installed = WorkspaceVersions.installedAkan(workspace.workspaceRoot);
    if (!installed) return diagnostics;
    const nameOf = ({ file }: VerifyDiagnostic) => VerifyLibraries.#file.exec(file ?? "")?.[1];
    const names = new Set(diagnostics.flatMap((diagnostic) => nameOf(diagnostic) ?? []));
    const fixes = new Map<VerifyDiagnostic, string>();
    for (const name of names) {
      const { behind } = await new LibSource(LibExecutor.from(workspace, name)).status(installed);
      if (!behind) continue;
      const inLibrary = diagnostics.filter((diagnostic) => nameOf(diagnostic) === name);
      const files = [...new Set(inLibrary.flatMap(({ file }) => file ?? []))];
      const own = await VerifyLibraries.ownLines(workspace, name, files);
      const older = `libs/${name} is of a release before akanjs ${behind}`;
      for (const diagnostic of inLibrary)
        if (!own) fixes.set(diagnostic, `${older}. Unless this code is your own: akan update-library ${name}`);
        else if (!VerifyLibraries.#isOwn(own, diagnostic))
          fixes.set(diagnostic, `${older}: akan update-library ${name}`);
    }
    return diagnostics.map((diagnostic) => {
      const fix = fixes.get(diagnostic);
      return fix ? { ...diagnostic, fix } : diagnostic;
    });
  }
}
