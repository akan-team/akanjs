import type { Workspace } from "@akanjs/devkit/command";
import { WorkspaceVersionCheck } from "@akanjs/devkit/command/workspaceVersionCheck";
import { LibExecutor } from "@akanjs/devkit/executors";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import { LibSource } from "@akanjs/devkit/workspace/libSource";

export class VerifyLibraries {
  static readonly #file = /^libs\/([^/]+)\//;

  /** Whether the library is what its release installed, with no edit since. */
  static async isAsReleased(workspace: Workspace, name: string) {
    return (await new LibSource(LibExecutor.from(workspace, name)).status()).drift === "clean";
  }

  //* An older release calls what the installed akanjs may have dropped, which reads as a fault in code nobody here wrote.
  static async withUpdates(workspace: Workspace, diagnostics: VerifyDiagnostic[]): Promise<VerifyDiagnostic[]> {
    const installed = WorkspaceVersionCheck.installedAkanVersion(workspace.workspaceRoot);
    if (!installed) return diagnostics;
    const nameOf = ({ file }: VerifyDiagnostic) => VerifyLibraries.#file.exec(file ?? "")?.[1];
    const names = new Set(diagnostics.flatMap((diagnostic) => nameOf(diagnostic) ?? []));
    const fixes = new Map<string, string>();
    for (const name of names) {
      const { behind } = await new LibSource(LibExecutor.from(workspace, name)).status(installed);
      if (behind) fixes.set(name, `libs/${name} is of a release before akanjs ${behind}: akan update-library ${name}`);
    }
    return diagnostics.map((diagnostic) => {
      const fix = fixes.get(nameOf(diagnostic) ?? "");
      return fix ? { ...diagnostic, fix } : diagnostic;
    });
  }
}
