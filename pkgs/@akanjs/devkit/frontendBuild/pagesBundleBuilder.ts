import fs from "node:fs";
import path from "node:path";
import type { BunPlugin } from "bun";
import type { PageEntry } from "../artifact/implicitRootLayout";
import { resolveSsrPageEntriesForApp } from "../artifact/implicitRootLayout";
import type { App } from "../command";
import { createBarrelImportsPlugin } from "../transforms/barrelImportsPlugin";
import { DateLocales } from "../transforms/dateLocales";
import { createExternalizeFrameworkPlugin } from "../transforms/externalizeFrameworkPlugin";
import { transformUseClient } from "../transforms/rscUseClientTransform";
import { RuntimeImports } from "../transforms/runtimeImports";
import { createServerDirnamePlugin } from "../transforms/serverDirnamePlugin";
import { ServerFetchRewrites } from "../transforms/serverFetchRewrites";
import { createUseClientBundlePlugin } from "../transforms/useClientBundlePlugin";
import type { BuildTarget } from "./buildTarget";
import { CsrDevPaths } from "./csrDevPaths";
import { NativePackageGuard } from "./nativePackageGuard";
import { PagesEntrySourceGenerator } from "./pagesEntrySourceGenerator";
import { RscReactImportGuard } from "./rscReactImportGuard";
import { RscServerRendererGuard } from "./rscServerRendererGuard";
import { ServerGraphFile } from "./serverGraphFile";

export interface BuildPagesBundleResult {
  bundlePath: string;
  /** Cache-bust value for `import(bundlePath?v=<buildId>)`. */
  buildId: number;
  splitting: boolean;
  entryBytes: number;
  outputBytes: number;
  outputCount: number;
  chunkCount: number;
}

const VIRTUAL_PAGES_ENTRY = "akan-pages-entry";

export class PagesBundleBuilder {
  #app: App;
  #target: BuildTarget;
  #pageEntries?: PageEntry[];
  #started = Date.now();
  #serverEnv: BunPlugin | undefined;

  constructor(app: App, target: BuildTarget, pageEntries?: PageEntry[], serverEnv?: BunPlugin) {
    this.#app = app;
    this.#target = target;
    this.#pageEntries = pageEntries;
    this.#serverEnv = serverEnv;
  }

  async build(): Promise<BuildPagesBundleResult> {
    const akanConfig = await this.#app.getConfig();
    const resolvedEntries =
      this.#pageEntries ?? (await resolveSsrPageEntriesForApp(this.#app, await this.#app.getPageKeys()));
    const entrySource = PagesEntrySourceGenerator.generate(resolvedEntries);
    const workspaceRoot = this.#app.workspace.workspaceRoot;
    const dev = !this.#target.production;
    const clientExports: Record<string, string[]> = {};
    const onClientModule = dev
      ? (file: string, exports: string[]) => {
          clientExports[CsrDevPaths.realpath(file)] = exports;
        }
      : undefined;
    const result = await Bun.build({
      entrypoints: [VIRTUAL_PAGES_ENTRY],
      outdir: `${this.#artifactDir}/server`,
      target: "bun",
      format: "esm",
      splitting: this.#splitting,
      minify: this.#target.minify,
      naming: {
        entry: "pages-[hash].[ext]",
        chunk: "chunks/[name]-[hash].[ext]",
        asset: "assets/[name]-[hash].[ext]",
      },
      define: this.#target.define("ssr"),
      development: this.#target.development,
      metafile: true,
      plugins: [
        //? First: the use-client plugins below load every module, and an env file must be swapped before they do.
        ...(this.#serverEnv ? [this.#serverEnv] : []),
        DateLocales.plugin(),
        RuntimeImports.plugin(this.#target),
        PagesBundleBuilder.createPagesEntryPlugin(entrySource),
        PagesBundleBuilder.createCssStubPlugin(),
        ServerFetchRewrites.plugin(),
        await createExternalizeFrameworkPlugin({ app: this.#app, extra: akanConfig.externalLibs }),
        akanConfig.barrelImports.length > 0
          ? await createBarrelImportsPlugin(this.#app, {
              pipeAfter: (source, args) =>
                transformUseClient(source, {
                  path: args.path,
                  workspaceRoot,
                  onClientModule,
                }),
            })
          : createUseClientBundlePlugin({ workspaceRoot, onClientModule }),
        ...(dev || this.#splitting ? [] : [createServerDirnamePlugin(this.#app.dist.cwdPath)]),
      ],
    });

    if (!result.success) throw new AggregateError(result.logs, "[PagesBundleBuilder] Bun.build failed");
    RscServerRendererGuard.assert(result.metafile, workspaceRoot);
    await RscReactImportGuard.assert(result, workspaceRoot);
    if (!dev) await NativePackageGuard.assert([result.metafile], this.#app);

    const entryArtifact = result.outputs.find((a) => a.kind === "entry-point");
    if (!entryArtifact) throw new Error("[PagesBundleBuilder] Bun.build emitted no entry-point artifact");

    const bundlePath = path.resolve(entryArtifact.path);
    const buildId = Date.now();
    if (dev && result.metafile)
      await ServerGraphFile.write(this.#artifactDir, this.#serverGraph(result.metafile, clientExports));
    const outputBytes = result.outputs.reduce((sum, output) => sum + output.size, 0);
    const chunkCount = result.outputs.filter((output) => output.kind === "chunk").length;
    this.#app.verbose(
      `[PagesBundleBuilder] ${path.basename(bundlePath)} emitted in ${Date.now() - this.#started}ms splitting=${this.#splitting} entry=${entryArtifact.size} bytes outputs=${result.outputs.length} chunks=${chunkCount} total=${outputBytes} bytes`,
    );
    return {
      bundlePath,
      buildId,
      splitting: this.#splitting,
      entryBytes: entryArtifact.size,
      outputBytes,
      outputCount: result.outputs.length,
      chunkCount,
    };
  }

  #serverGraph(metafile: Bun.BuildMetafile, clientExports: Record<string, string[]>) {
    const inputs = Object.keys(metafile.inputs)
      .filter((input) => !input.includes("node_modules"))
      .map((input) => path.resolve(input))
      .filter((input) => fs.existsSync(input))
      .map((input) => CsrDevPaths.realpath(input));
    return { inputs, clientExports };
  }

  get #artifactDir(): string {
    return this.#target.artifactDir;
  }

  get #splitting(): boolean {
    return process.env.AKAN_SERVER_PAGES_SPLITTING === "1";
  }

  static createPagesEntryPlugin(source: string): BunPlugin {
    return {
      name: "akan-pages-entry",
      setup(build) {
        build.onResolve({ filter: /^akan-pages-entry$/ }, () => ({
          path: VIRTUAL_PAGES_ENTRY,
          namespace: "akan-virtual",
        }));
        build.onLoad({ filter: /^akan-pages-entry$/, namespace: "akan-virtual" }, () => ({
          contents: source,
          loader: "tsx",
        }));
      },
    };
  }

  static createCssStubPlugin(): BunPlugin {
    return {
      name: "akan-css-stub",
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, () => ({
          contents: "",
          loader: "js",
        }));
      },
    };
  }
}
