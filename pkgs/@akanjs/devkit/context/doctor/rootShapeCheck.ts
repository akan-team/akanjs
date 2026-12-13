import path from "node:path";
import type { WorkspaceExecutor } from "../../executors";
import { LayoutCheck, type LayoutRule, type LayoutViolation } from "../../workspace/layoutCheck";
import type { AkanSysContext } from "../akanContext";
import { type DoctorFindings, repairAction } from "./doctorFindings";

const rootRules: ReadonlySet<LayoutRule> = new Set([
  "akan.layout.app-root-file",
  "akan.layout.app-root-folder",
  "akan.layout.lib-root-file",
  "akan.layout.lib-root-folder",
]);

export class RootShapeCheck {
  //? The codes doctor reported before the layout rules had one name; the rest take the rule's own last segment.
  static codeOf(sys: Pick<AkanSysContext, "type">, rule: LayoutRule) {
    if (rootRules.has(rule)) return `${sys.type}-root-unknown-entry`;
    return rule === "akan.layout.facet-index-shadow" ? "facet-index-shadowed" : rule.slice("akan.layout.".length);
  }

  static async run(workspace: WorkspaceExecutor, systems: AkanSysContext[], findings: DoctorFindings) {
    for (const sys of systems) {
      const root = path.join(workspace.workspaceRoot, sys.path);
      for (const violation of await LayoutCheck.run({ type: sys.type, name: sys.name, root }))
        findings.report(
          {
            severity: "error",
            code: RootShapeCheck.codeOf(sys, violation.rule),
            path: violation.path,
            message: RootShapeCheck.#messageOf(violation),
          },
          violation.rule === "akan.layout.facet-index-shadow"
            ? repairAction("generated", `akan sync ${sys.name}`, `Delete ${violation.path} by hand, then sync.`, false)
            : repairAction(
                "module-shape",
                `akan repair module-shape --app ${sys.name}`,
                `Review ${sys.type} layout and remove, rename or move the entry sync refuses.`,
                false,
              ),
        );
    }
  }

  static #messageOf({ path: entryPath, rule, hint }: LayoutViolation) {
    return rule === "akan.layout.facet-index-shadow" ? `${entryPath} ${hint}` : `${entryPath}: ${hint}`;
  }
}
