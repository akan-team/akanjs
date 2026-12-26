import path from "node:path";
import { AppWorkerPath } from "akanjs/server/appWorkerPath";
import { BUILD_ENV_MODULE } from "akanjs/server/lifecycle/buildEnv";
import { EnvProfile } from "akanjs/server/lifecycle/envProfile";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import { BuildMetafile } from "../frontendBuild/buildMetafile";
import { NativePackageGuard } from "../frontendBuild/nativePackageGuard";
import { DateLocales } from "../transforms/dateLocales";
import { RuntimeImports } from "../transforms/runtimeImports";
import { createServerDirnamePlugin } from "../transforms/serverDirnamePlugin";
import { akanjsFileOf } from "../workspace/akanjsFile";
import type { BuildServerEnv } from "./buildServerEnv";

const MAIN_BUNDLE = "main.bundle.js";
const OPS_BUNDLE = "ops.bundle.js";
//? A build without splitting takes a lazy import in, so every gateway would hold the commands of `main.js ops`.
const opsApart: BunPlugin = {
  name: "akan-ops-apart",
  setup(build) {
    build.onResolve({ filter: /^\.\/ops\/opsCommand$/ }, () => ({ path: `./${OPS_BUNDLE}`, external: true }));
  },
};

const SSR_RENDER_EXTERNALS = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/server.browser",
  "react-server-dom-webpack",
  "react-server-dom-webpack/server.node",
  "react-server-dom-webpack/client.node",
  "react-server-dom-webpack/client.browser",
] as const;

// Mangling renames classes, and `this.constructor.name` names loggers, exceptions and guards; `minify.keepNames`
// is a no-op as of Bun 1.4.2.
export const AKAN_BACKEND_MINIFY = { whitespace: true, syntax: true, identifiers: false } as const;

export const AKAN_OPTIONAL_BACKEND_EXTERNALS = ["bullmq", "ioredis", "postgres", "protobufjs"] as const;

export class BackendBuild {
  readonly #app: App;
  readonly #serverEnv: BuildServerEnv;
  readonly #verify: boolean;

  constructor(app: App, serverEnv: BuildServerEnv, { verify = false }: { verify?: boolean } = {}) {
    this.#app = app;
    this.#serverEnv = serverEnv;
    this.#verify = verify;
  }

  async build() {
    const { externalLibs, web, baseDevEnv, branches, i18n } = await this.#app.getConfig();
    const backendEntryPoints = [`${this.#app.cwdPath}/main.ts`, `${this.#app.cwdPath}/server.ts`];
    for (const entrypoint of backendEntryPoints) {
      if (!(await Bun.file(entrypoint).exists())) throw new Error(`Backend entrypoint not found: ${entrypoint}`);
    }
    const sharedConfig = {
      outdir: this.#app.dist.cwdPath,
      target: "bun",
      minify: AKAN_BACKEND_MINIFY,
      naming: { entry: "[name].[ext]", chunk: "chunk-[hash].[ext]" },
      define: {
        // `akan build` must embed production react-server-dom regardless of the shell's NODE_ENV.
        "process.env.NODE_ENV": JSON.stringify("production"),
        [`process.env.${EnvProfile.carriedKey}`]: JSON.stringify(EnvProfile.format(this.#serverEnv.profiles)),
      },
      plugins: [DateLocales.plugin(i18n.locales), RuntimeImports.plugin(this.#app.workspace)],
    } satisfies Omit<Bun.BuildConfig, "entrypoints">;
    const serverEnvPlugin = this.#serverEnv.plugin(baseDevEnv.env, branches);
    const backendConfig = {
      ...sharedConfig,
      metafile: true,
      plugins: [
        ...sharedConfig.plugins,
        this.#createExternalSpecifiersPlugin(externalLibs),
        serverEnvPlugin,
        createServerDirnamePlugin(this.#app.dist.cwdPath),
      ],
    };
    const buildEnvResult = await this.#buildOrThrow("build-env", {
      ...sharedConfig,
      entrypoints: [this.#resolveServerFile("lifecycle/loadBuildEnv.ts")],
      naming: { entry: BUILD_ENV_MODULE },
    });
    //* Built apart so main.js keeps its own module copies; splitting moves lazy vendor `import()`s out of the boot parse.
    const [mainResult, opsResult, serverResult] = [
      await this.#buildOrThrow("backend", {
        ...backendConfig,
        entrypoints: [backendEntryPoints[0]],
        naming: { entry: MAIN_BUNDLE },
        plugins: [opsApart, ...backendConfig.plugins],
        ...(this.#verify ? { banner: this.#verifyBanner() } : {}),
      }),
      await this.#buildOrThrow("ops", {
        ...backendConfig,
        entrypoints: [this.#resolveServerFile("ops/opsCommand.ts")],
        naming: { entry: OPS_BUNDLE },
      }),
      await this.#buildOrThrow("backend", { ...backendConfig, entrypoints: [backendEntryPoints[1]], splitting: true }),
    ];
    // Nothing spawns the RSC worker without SSR, so an api-only image does not carry it.
    const rscWorkerResult = web.ssr
      ? await this.#buildOrThrow("rsc-worker", {
          ...backendConfig,
          entrypoints: [this.#resolveRscWorkerBuildEntry()],
          conditions: ["react-server"],
          //? The server has checked every model by the time it starts this worker, which leaves the checks out as a page does.
          define: { ...sharedConfig.define, "process.env.AKAN_BUNDLE_COMMAND": JSON.stringify("build") },
        })
      : null;
    const consoleRuntimeResult = await this.#buildOrThrow("console-runtime", {
      ...sharedConfig,
      entrypoints: [this.#resolveServerFile("console.ts")],
      naming: { entry: "console-runtime.[ext]", chunk: "chunk-[hash].[ext]" },
    });
    await Bun.write(
      path.join(this.#app.dist.cwdPath, "main.js"),
      `import "./${BUILD_ENV_MODULE}";\nawait import("./${MAIN_BUNDLE}");\n`,
    );
    await this.#writeConsoleShim();
    const workerResults = await this.#buildWorkers(backendConfig);
    await NativePackageGuard.assert(
      [mainResult, opsResult, serverResult, rscWorkerResult, ...workerResults].map((result) => result?.metafile),
      this.#app,
    );
    const results = [
      buildEnvResult,
      mainResult,
      opsResult,
      serverResult,
      rscWorkerResult,
      consoleRuntimeResult,
      ...workerResults,
    ];
    return {
      entrypoints: backendEntryPoints.length + (rscWorkerResult ? 3 : 2) + workerResults.length,
      outputs: results.reduce((sum, result) => sum + (result?.outputs.length ?? 0), 2),
    };
  }

  //? `bun main.js` in dist/apps/<app> is a documented way to run a build, and a verify output has no CSR bundle or
  //? production env file, so its main.js refuses to boot before any app module runs.
  #verifyBanner() {
    const { name, dist, workspace } = this.#app;
    const message = `${path.relative(workspace.workspaceRoot, dist.cwdPath)} holds the partial output of akan verify, not a build. Run \`akan build ${name}\` and start dist/apps/${name}.`;
    return `console.error(${JSON.stringify(message)});process.exit(1);`;
  }

  //* Never a chunk of server.js: the process that runs a worker loads nothing of the server, nor the server of it.
  async #buildWorkers(backendConfig: Omit<Bun.BuildConfig, "entrypoints">) {
    const results: Bun.BuildOutput[] = [];
    for (const [name, { owner, entry }] of await this.#app.selectWorkers()) {
      if (!(await Bun.file(entry).exists()))
        throw new Error(
          `${owner}: workers.${name} names ${path.relative(this.#app.workspace.workspaceRoot, entry)}, which does not exist.`,
        );
      results.push(
        await this.#buildOrThrow(`worker ${name}`, {
          ...backendConfig,
          outdir: path.join(this.#app.dist.cwdPath, AppWorkerPath.dir),
          entrypoints: [entry],
          naming: { entry: `${name}.[ext]`, chunk: "chunk-[hash].[ext]" },
        }),
      );
    }
    return results;
  }

  async #writeConsoleShim() {
    await Bun.write(
      path.join(this.#app.dist.cwdPath, "console.js"),
      `process.env.AKAN_COMMAND_TYPE = "console";
const { cnst, db, dict, option, server, sig, srv } = await import("./server.js");
const { assertAkanConsoleAllowed, startAkanConsole } = await import("./console-runtime.js");

const run = async () => {
  assertAkanConsoleAllowed();
  await server.start({ listen: false, web: false });
  try {
    await startAkanConsole(server, { globals: { cnst, db, dict, option, sig, srv } });
  } finally {
    await server.stop();
  }
};

void run().catch((error) => {
  console.error(error);
  process.exit(1);
});
`,
    );
  }

  #resolveRscWorkerBuildEntry(): string {
    const { workspaceRoot } = this.#app.workspace;
    return (
      akanjsFileOf(workspaceRoot, "akanjs/server/rsc-worker") ??
      path.join(workspaceRoot, "pkgs/akanjs/server/worker/rscWorker.tsx")
    );
  }

  #resolveServerFile(file: string): string {
    const { workspaceRoot } = this.#app.workspace;
    return akanjsFileOf(workspaceRoot, "akanjs/server", file) ?? path.join(workspaceRoot, "pkgs/akanjs/server", file);
  }

  //? Opt-in and outside `dist/`: a metafile is the size of the module graph, and `dist/` is what the image copies.
  async #buildOrThrow(label: string, config: Bun.BuildConfig): Promise<Bun.BuildOutput> {
    const metafileDir = BuildMetafile.dirOf(this.#app.workspace.workspaceRoot, this.#app.cwdPath);
    const result = await Bun.build(metafileDir ? { ...config, metafile: true } : config);
    if (!result.success) throw new AggregateError(result.logs, `[${label}] Bun.build failed`);
    if (metafileDir && result.metafile) {
      const entry = path.parse(String(config.entrypoints[0] ?? label)).name;
      await BuildMetafile.write(metafileDir, entry, result.metafile);
    }
    return result;
  }

  #createExternalSpecifiersPlugin(externalLibs: readonly string[]): BunPlugin {
    const specifiers = new Set([...externalLibs, ...SSR_RENDER_EXTERNALS, ...AKAN_OPTIONAL_BACKEND_EXTERNALS]);
    const escaped = [...specifiers].map((specifier) => specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const filter = new RegExp(`^(${escaped.join("|")})(?:/.*)?$`);
    return {
      name: "akan-backend-externalize-specifiers",
      setup(build) {
        build.onResolve({ filter }, (args) => ({ path: args.path, external: true }));
      },
    };
  }
}
