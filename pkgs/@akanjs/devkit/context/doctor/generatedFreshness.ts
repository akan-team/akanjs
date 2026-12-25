import path from "node:path";
import type { WorkspaceExecutor } from "../../executors";
import { type GeneratedSyncState, workflowSyncDir } from "../../workflow";
import type { GeneratedFilesFreshness } from "../akanContext";
import { safeReadDir, safeReadJson } from "../safeRead";

const unknownGeneratedFilesFreshness: GeneratedFilesFreshness = {
  status: "unknown" as const,
  message: "Run sync before validation so generated Akan files match the current source conventions.",
  refreshCommand: "akan sync <app-or-lib>",
  verifyingCommands: ["akan verify <app-or-lib>"],
};

const readGeneratedSyncStates = async (workspace: WorkspaceExecutor) => {
  const syncDir = path.join(workspace.workspaceRoot, workflowSyncDir);
  const [entries, syss] = await Promise.all([safeReadDir(syncDir), workspace.getSyss()]);
  const names = new Set(syss.flat());
  const states = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => safeReadJson<GeneratedSyncState>(path.join(syncDir, entry.name))),
  );
  return states.filter(
    (state): state is GeneratedSyncState =>
      !!state && state.schemaVersion === 1 && names.has(state.target) && typeof state.syncedAt === "string",
  );
};

export const generatedFreshnessFromStates = async (workspace: WorkspaceExecutor): Promise<GeneratedFilesFreshness> => {
  const states = await readGeneratedSyncStates(workspace);
  if (states.length === 0) return unknownGeneratedFilesFreshness;
  const targets = states
    .sort((a, b) => a.target.localeCompare(b.target))
    .map((state) => ({
      target: state.target,
      status: state.status === "passed" ? ("fresh" as const) : ("stale" as const),
      lastSyncedAt: state.syncedAt,
      runId: state.runId,
      generatedFiles: state.generatedFiles.map((file) => file.path),
      reason:
        state.status === "passed"
          ? `Generated files were refreshed by ${state.command}.`
          : `The last ${state.command} failed.`,
    }));
  const failed = targets.filter((target) => target.status === "stale");
  if (failed.length)
    return {
      status: "stale",
      message: `The last sync failed for ${failed.map(({ target, lastSyncedAt }) => `${target} at ${lastSyncedAt}`).join(" and ")}. Generated files may be behind their sources until it passes.`,
      refreshCommand: failed.map(({ target }) => `akan sync ${target}`).join(" && "),
      verifyingCommands: failed.map(({ target }) => `akan verify ${target}`),
      targets,
    };
  const last = targets.reduce((a, b) => (b.lastSyncedAt > a.lastSyncedAt ? b : a));
  return {
    status: "fresh",
    message: `Generated files were refreshed for ${last.target} at ${last.lastSyncedAt}. A file added, renamed or deleted since then needs another sync.`,
    refreshCommand: "akan sync <app-or-lib>",
    verifyingCommands: ["akan verify <app-or-lib>"],
    targets,
  };
};
