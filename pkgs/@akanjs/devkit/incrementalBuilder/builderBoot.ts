import path from "node:path";
import type { Logger } from "akanjs/common";
import type { BaseBuildArtifact } from "akanjs/server/buildContract";
import type { App } from "../command";
import { BuildTarget } from "../frontendBuild/buildTarget";
import type { ClientEntryDiscovery } from "../frontendBuild/clientBuildTypes";
import { GraphClientEntryDiscovery } from "../frontendBuild/clientEntryDiscovery";
import { HmrWatcher } from "../frontendBuild/hmrWatcher";
import { SourceMtimeIndex } from "../frontendBuild/sourceMtimeIndex";
import { WatchRootResolver } from "../frontendBuild/watchRootResolver";
import type { BootRouteBuild } from "./bootRouteBuild";
import type { OptimizedFonts } from "./buildBatchProtocol";
import type { BuildBatchRunner } from "./buildBatchRunner";
import { BuilderChannel } from "./builderChannel";
import type { UnlistedModules } from "./unlistedModules";

export interface IncrementalBuilderOptions {
  app: App;
  artifact: BaseBuildArtifact;
  watch: boolean;
  optimizedFonts: OptimizedFonts;
  discovery: ClientEntryDiscovery;
  unlisted: UnlistedModules;
  initialGeneration?: number;
  baseline?: SourceMtimeIndex;
  bootRoutes?: BootRouteBuild | null;
}

type IncrementalBuilderBootDeps = Pick<IncrementalBuilderOptions, "artifact" | "optimizedFonts" | "discovery"> & {
  basePhaseMs: Record<string, number>;
};

export class BuilderBoot {
  //? Before the boot build reads the sources: taken after it, a save made meanwhile counted as known and was never built.
  static async baselineOf(app: App): Promise<SourceMtimeIndex> {
    const baseline = new SourceMtimeIndex({ roots: await new WatchRootResolver(app).resolve() });
    await baseline.prime();
    return baseline;
  }

  // Discovery stays in-process because route builds need it live; it is free at boot, building its graph lazily.
  static async buildBootDeps(
    app: App,
    runner: BuildBatchRunner,
    bootRoutes: BootRouteBuild | null = null,
  ): Promise<IncrementalBuilderBootDeps> {
    const result = await runner.run({
      appName: app.name,
      workspaceRoot: app.workspace.workspaceRoot,
      repoName: app.workspace.repoName,
      generation: 0,
      needs: ["base"],
      changedFiles: [],
      pageKeys: null,
      optimizedFonts: null,
      cssAssets: null,
      artifactDir: path.resolve(BuildTarget.artifactDirOf(app.cwdPath)),
    });
    // Throws rather than degrading quietly: `main` catches it to enter degraded watch mode.
    if (result.errors.base) throw new Error(result.errors.base);
    if (!result.artifact || !result.optimizedFonts)
      throw new Error("boot build reported success without an artifact; the build worker likely died");
    const discovery = (await bootRoutes?.discovery) ?? (await GraphClientEntryDiscovery.create(app));
    return {
      artifact: result.artifact,
      optimizedFonts: result.optimizedFonts,
      discovery,
      basePhaseMs: result.basePhaseMs ?? {},
    };
  }

  // A boot compile error must not kill the builder, the dev server's only file watcher: report it, emit builder-ready
  // so the backend keeps the last-good artifact, and retry the boot build on every change.
  static recoverBoot<Builder>(
    app: App,
    bootError: unknown,
    logger: Logger,
    runner: BuildBatchRunner,
    {
      initialGeneration,
      baseline,
      unlisted,
    }: Pick<IncrementalBuilderOptions, "baseline" | "unlisted"> & { initialGeneration: number },
    create: (options: IncrementalBuilderOptions) => Builder,
  ): Promise<{ builder: Builder; changedFiles: string[] }> {
    const firstMessage = bootError instanceof Error ? bootError.message : String(bootError);
    logger.error(`boot build failed; entering degraded watch mode until the error is fixed: ${firstMessage}`);
    let generation = initialGeneration;
    const sendFailure = (files: string[], message: string) => {
      BuilderChannel.emit({
        type: "build-status",
        data: { generation, phase: "pages", ok: false, files, message: `Boot build failed: ${message}` },
      });
    };
    sendFailure([], firstMessage);
    BuilderChannel.emit({ type: "builder-ready" });
    // Nothing builds until a save fixes the boot, so the next app's boot need not wait for this one.
    BuilderChannel.emit({ type: "boot-armed" });
    return new Promise((resolve, reject) => {
      void (async () => {
        const roots = await new WatchRootResolver(app).resolve();
        const watcher = new HmrWatcher({
          roots,
          logger,
          baseline,
          onBatch: async (batch) => {
            generation += 1;
            unlisted.note(batch.files);
            const files = [...batch.files].sort();
            try {
              // A broken akan.config.ts caches its import failure; re-import it before rebuilding.
              if (new Set(batch.kinds).has("config")) await app.getConfig({ refresh: true });
              const deps = await BuilderBoot.buildBootDeps(app, runner);
              BuilderChannel.emit({ type: "base-built", phaseMs: deps.basePhaseMs });
              const builder = create({ app, watch: true, initialGeneration: generation, baseline, unlisted, ...deps });
              watcher.stop();
              logger.info(`boot build recovered generation=${generation}`);
              resolve({ builder, changedFiles: files });
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              logger.error(`boot build retry failed: ${message}`);
              sendFailure(files, message);
            }
          },
        });
        await watcher.start();
        logger.warn(`[degraded] watching ${roots.length} roots for a fix`);
      })().catch(reject);
    });
  }

  //? A replacement builder continues past the host's last generation: from 0, the save fixing an error read older than
  //? the failure the tabs hold, and from that generation itself its arming builds' ok did not read as the fix either.
  static initialGeneration(): number {
    const generation = Number(process.env.AKAN_BUILDER_INITIAL_GENERATION);
    return Number.isInteger(generation) && generation > 0 ? generation + 1 : 0;
  }
}
