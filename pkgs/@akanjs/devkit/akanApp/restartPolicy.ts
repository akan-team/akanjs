import type { BuilderMessage, ChangeBatch, DevChangePlan, DevChangeRole } from "akanjs/server/buildContract";
import { generationValue } from "./devHostState";

export const shouldRestartDevHostByDevPlan = (message: Extract<BuilderMessage, { type: "invalidate" }>): boolean =>
  message.devPlan.actions.includes("restart-dev-host");

export interface BackendRestartReason {
  generation?: number;
  files: string[];
  roles: Extract<DevChangeRole, "server" | "shared" | "barrel" | "config">[];
}

const RESTART_ROLE_ORDER: BackendRestartReason["roles"] = ["server", "shared", "barrel", "config"];

export const backendRestartReasonFromMessage = (
  message: Extract<BuilderMessage, { type: "invalidate" }>,
): BackendRestartReason => {
  const roleSet = new Set<BackendRestartReason["roles"][number]>();
  for (const role of message.devPlan.roles) {
    if (role === "server" || role === "shared" || role === "barrel" || role === "config") roleSet.add(role);
  }
  return {
    generation: message.devPlan.generation,
    files: [...new Set(message.files)].sort(),
    roles: RESTART_ROLE_ORDER.filter((role) => roleSet.has(role)),
  };
};

export const mergeBackendRestartReasons = (
  current: BackendRestartReason | null,
  next: BackendRestartReason,
): BackendRestartReason => ({
  generation:
    generationValue(next.generation) >= generationValue(current?.generation) ? next.generation : current?.generation,
  files: [...new Set([...(current?.files ?? []), ...next.files])].sort(),
  roles: RESTART_ROLE_ORDER.filter((role) => current?.roles.includes(role) || next.roles.includes(role)),
});

export const shouldRefreshConfigOnIdleWake = (batch: ChangeBatch | null): boolean =>
  !!batch && batch.kinds.has("config");

const mergeDevPlans = (current: DevChangePlan, next: DevChangePlan): DevChangePlan => {
  const reasonByFile: Record<string, string[]> = { ...current.reasonByFile };
  for (const [file, reasons] of Object.entries(next.reasonByFile)) {
    reasonByFile[file] = [...new Set([...(reasonByFile[file] ?? []), ...reasons])].sort();
  }
  const actions = [...new Set([...current.actions, ...next.actions])].sort();
  return {
    generation: Math.max(current.generation, next.generation),
    files: [...new Set([...current.files, ...next.files])].sort(),
    generatedFiles: [...new Set([...current.generatedFiles, ...next.generatedFiles])].sort(),
    roles: [...new Set([...current.roles, ...next.roles])].sort(),
    actions,
    reasonByFile,
    metadataFiles: [...new Set([...current.metadataFiles, ...next.metadataFiles])].sort(),
    restartsBackend: (current.restartsBackend || next.restartsBackend) && !actions.includes("report-error"),
  };
};

/** What a dev-host restart reads off a change: an idle wake's config restart has no builder plan behind it. */
export type DevRestartChange = Pick<Extract<BuilderMessage, { type: "invalidate" }>, "kinds" | "files" | "generation">;

export const mergeRestartChanges = (current: DevRestartChange, next: DevRestartChange): DevRestartChange => {
  const generation = Math.max(generationValue(current.generation), generationValue(next.generation));
  return {
    kinds: [...new Set([...current.kinds, ...next.kinds])].sort(),
    files: [...new Set([...current.files, ...next.files])].sort(),
    generation: generation >= 0 ? generation : undefined,
  };
};

export const mergeInvalidateMessages = (
  current: Extract<BuilderMessage, { type: "invalidate" }>,
  next: Extract<BuilderMessage, { type: "invalidate" }>,
): Extract<BuilderMessage, { type: "invalidate" }> => ({
  type: "invalidate",
  ...mergeRestartChanges(current, next),
  devPlan: mergeDevPlans(current.devPlan, next.devPlan),
});
