import { MacroStandIn } from "../../transforms/macroStandIn";
import type { DoctorFindings } from "./doctorFindings";

export class WorkspacePathCheck {
  static run(workspaceRoot: string, findings: Pick<DoctorFindings, "push">) {
    if (!workspaceRoot.includes("'")) return;
    const refusal = MacroStandIn.refusalOf(workspaceRoot);
    const finding = { code: "workspace-path-apostrophe", path: workspaceRoot };
    if (refusal) findings.push({ ...finding, severity: "error", message: refusal });
    else
      findings.push({
        ...finding,
        severity: "warning",
        message:
          'The path of this workspace has an apostrophe. Akan builds here, but Bun cannot load an import of your own `with { type: "macro" }` from such a path. If you have one, move the workspace to a folder without an apostrophe.',
      });
  }
}
