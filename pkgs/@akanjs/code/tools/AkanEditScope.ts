import { type GitSnapshot, GitStatus } from "@akanjs/devkit/workspace/gitStatus";

export interface AkanEditScopeResult {
  paths: string[];
  apps: string[];
  libs: string[];
  pkgs: string[];
  /** A created, deleted or renamed file under `apps/**` or `libs/**` — the only kind a barrel has to catch up with. */
  needsSync: boolean;
  touchesTsx: boolean;
}

export const emptyEditScope: AkanEditScopeResult = {
  paths: [],
  apps: [],
  libs: [],
  pkgs: [],
  needsSync: false,
  touchesTsx: false,
};

// Read from git, not tool events: an edit made through `bash` (a heredoc, sed, a codemod) produces no write tool call.
export class AkanEditScope {
  static snapshot(cwd: string): Promise<GitSnapshot> {
    return GitStatus.snapshot(cwd);
  }

  static async since(cwd: string, before: GitSnapshot): Promise<AkanEditScopeResult> {
    return AkanEditScope.between(before, await AkanEditScope.snapshot(cwd));
  }

  static between(before: GitSnapshot, after: GitSnapshot): AkanEditScopeResult {
    const entries = GitStatus.changedBetween(before, after);
    if (!entries.length) return emptyEditScope;
    const paths = entries.map((entry) => entry.file);
    return {
      paths,
      apps: GitStatus.targetsOf(paths, "apps"),
      libs: GitStatus.targetsOf(paths, "libs"),
      pkgs: GitStatus.targetsOf(paths, "pkgs"),
      needsSync: entries.some((entry) => /[ARD?]/.test(entry.code) && /^(apps|libs)\//.test(entry.file)),
      touchesTsx: paths.some((file) => file.endsWith(".tsx")),
    };
  }
}
