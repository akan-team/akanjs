import { afterEach, spyOn } from "bun:test";
import path from "node:path";
import type { App } from "../command";
import { AppExecutor } from "../executors";
import { CsrArtifactBuilder } from "../frontendBuild";
import { createTempApp, isolateEnv, tempRoots, writeText } from "../test/testHelpers";
import { ApplicationBuildRunner, type ApplicationBuildRunnerOptions } from "./applicationBuildRunner";

export interface StagedBuild {
  root: string;
  app: App;
  runner: ApplicationBuildRunner;
  /** Every call of the bundler, in turn. */
  bundles: Bun.BuildConfig[];
  /** What the build says at its end or on its way, `<level>: <message>`. */
  lines: string[];
  /** What a reporter hears, `<start|done|fail> <phase>`. */
  heard: string[];
}

interface Staging {
  config?: string;
  files?: Record<string, string>;
  options?: ApplicationBuildRunnerOptions;
  /** What the bundler answers for a call; one empty success by default. */
  bundle?: (config: Bun.BuildConfig) => Partial<Bun.BuildOutput> | Promise<Partial<Bun.BuildOutput>>;
  prepare?: (root: string) => Promise<unknown>;
}

/** The bundler itself, for a staged build that needs one bundle written. */
export const realBundler = Bun.build;

/** Registers what stages an app whose build runs every phase, with a bundler and a CSR build that write nothing. */
export const stagedBuilds = () => {
  isolateEnv({ AKAN_PUBLIC_ENV: "local" });
  const track = tempRoots();
  const restores: (() => void)[] = [];
  afterEach(() => {
    for (const restore of restores.splice(0)) restore();
  });
  return async ({ config, files = {}, options = {}, bundle, prepare }: Staging = {}): Promise<StagedBuild> => {
    const { root, workspace } = track(await createTempApp("portal"));
    for (const [file, content] of Object.entries({ "main.ts": "", "server.ts": "", ...files }))
      await writeText(path.join(root, "apps/portal", file), content);
    if (config) await writeText(path.join(root, "apps/portal/akan.config.ts"), `export default ${config};\n`);
    await prepare?.(root);
    const app = AppExecutor.from(workspace, "portal");
    const bundles: Bun.BuildConfig[] = [];
    const lines: string[] = [];
    const heard: string[] = [];
    const bundler = spyOn(Bun, "build").mockImplementation((async (asked: Bun.BuildConfig) => {
      bundles.push(asked);
      return { success: true, outputs: [], logs: [], ...(await bundle?.(asked)) };
    }) as typeof Bun.build);
    const csr = spyOn(CsrArtifactBuilder.prototype, "build").mockImplementation(
      async () => ({ outputDir: "the csr folder" }) as Awaited<ReturnType<CsrArtifactBuilder["build"]>>,
    );
    const levels = (["debug", "info", "warn"] as const).map((level) =>
      spyOn(app.logger, level).mockImplementation((message: string) => void lines.push(`${level}: ${message}`)),
    );
    restores.push(...[bundler, csr, ...levels].map((spy) => () => spy.mockRestore()));
    app.prepareCommand = async () => {
      heard.push("prepared");
      return { env: {} };
    };
    const runner = new ApplicationBuildRunner(app, {
      fast: true,
      reporter: {
        phaseStart: ({ id }) => void heard.push(`start ${id}`),
        phaseDone: ({ id }) => void heard.push(`done ${id}`),
        phaseFail: ({ id }) => void heard.push(`fail ${id}`),
      },
      ...options,
    });
    return { root, app, runner, bundles, lines, heard };
  };
};
