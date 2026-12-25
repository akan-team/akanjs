import type { BuilderEvent, ChangeBatch, DevChangePlan } from "akanjs/server/buildContract";
import type { DevChangePlanner, GeneratedIndexSyncResult } from "../frontendBuild";

export interface PrepareDevWatchBatchOptions {
  generation: number;
  batch: ChangeBatch;
  indexSync: GeneratedIndexSyncResult;
  changePlanner: DevChangePlanner;
  movedFilters?: string[];
}

export interface PreparedDevWatchBatch {
  files: string[];
  kinds: ("code" | "css" | "config")[];
  expandedBatch: ChangeBatch;
  devPlan: DevChangePlan;
  event: Extract<BuilderEvent, { type: "invalidate" }>;
  hasSyncErrors: boolean;
}

export const prepareDevWatchBatch = ({
  generation,
  batch,
  indexSync,
  changePlanner,
  movedFilters,
}: PrepareDevWatchBatchOptions): PreparedDevWatchBatch => {
  const files = [...new Set([...batch.files, ...indexSync.changedFiles])].sort();
  const kindSet = new Set(batch.kinds);
  if (indexSync.changedFiles.length > 0) kindSet.add("code");
  const kinds = [...kindSet];
  const expandedBatch: ChangeBatch = { files, kinds: kindSet };
  const devPlan = changePlanner.plan({
    generation,
    files,
    kinds,
    generatedFiles: indexSync.changedFiles,
    movedFilters,
    syncFailed: indexSync.errors.length > 0,
  });

  return {
    files,
    kinds,
    expandedBatch,
    devPlan,
    event: { type: "invalidate", kinds, files, generation, devPlan },
    hasSyncErrors: indexSync.errors.length > 0,
  };
};
