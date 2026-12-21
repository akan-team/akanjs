import type { WorkspaceExecutor } from "../../executors";
import { GitHooks } from "../../workspace/gitHooks";
import { type DoctorFindings, repairAction } from "./doctorFindings";

export class GitHooksCheck {
  static async run(workspace: WorkspaceExecutor, findings: DoctorFindings) {
    const state = await GitHooks.inspect(workspace.workspaceRoot);
    if (state === "wired" || state === "none") return;
    const why =
      state === "unwired"
        ? `git does not run it, since core.hooksPath is not set to ${GitHooks.dir}`
        : "git skips it, since the file is not executable";
    findings.report(
      {
        severity: "warning",
        code: "git-hook-not-wired",
        path: GitHooks.hook,
        message: `${GitHooks.hook} formats and lints a commit, but ${why}.`,
      },
      repairAction("lint", "akan repair lint", `Point git at ${GitHooks.dir} and make the hook executable.`, true),
    );
  }
}
