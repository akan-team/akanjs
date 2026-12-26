import type { BunPlugin } from "bun";
import type { App } from "../command";
import { barrelImportsPlugins } from "../transforms/barrelImportsPlugin";
import { KeptFiles } from "../transforms/keptFiles";
import { ReactIconImports } from "../transforms/reactIconImports";
import type { RouteRuntime } from "../transforms/routeRuntime";
import { SignalDescriptors } from "../transforms/signalDescriptors";
import type { BuildTarget } from "./buildTarget";
import { VendorFileImports } from "./vendorFileImports";

export interface BrowserBundlePluginsOptions {
  buildTarget: BuildTarget;
  pipeAfter?: (source: string, args: { path: string }) => string | null;
}

/** The plugins of a build's browser bundles, which keep what they read from one bundle to the next. */
export class BrowserBundlePlugins {
  readonly #app: App;
  readonly #icons: ReactIconImports;
  readonly #vendorFiles: VendorFileImports;
  readonly #barrels: Awaited<ReturnType<typeof barrelImportsPlugins>>;
  #signals: SignalDescriptors | null = null;

  static async of(app: App, { buildTarget, pipeAfter }: BrowserBundlePluginsOptions): Promise<BrowserBundlePlugins> {
    const icons = ReactIconImports.forApp(app);
    const vendorFiles = await VendorFileImports.of(app.workspace.workspaceRoot);
    const barrels = await barrelImportsPlugins(app, {
      pipeAfter: icons.pipe(pipeAfter),
      external: vendorFiles.specifiers,
      inParts: buildTarget.production,
      files: new KeptFiles(),
    });
    return new BrowserBundlePlugins(app, icons, vendorFiles, barrels);
  }

  private constructor(
    app: App,
    icons: ReactIconImports,
    vendorFiles: VendorFileImports,
    barrels: Awaited<ReturnType<typeof barrelImportsPlugins>>,
  ) {
    this.#app = app;
    this.#icons = icons;
    this.#vendorFiles = vendorFiles;
    this.#barrels = barrels;
  }

  get external() {
    return this.#vendorFiles.specifiers;
  }

  of(routeRuntime: RouteRuntime | null): BunPlugin[] {
    return [
      this.#icons.plugin,
      ...(routeRuntime ? [this.#signalsOf(routeRuntime)] : []),
      this.#vendorFiles.plugin(),
      this.#barrels(routeRuntime),
    ];
  }

  #signalsOf(routeRuntime: RouteRuntime): BunPlugin {
    const scopes = routeRuntime.table.layers.map(({ scope }) => scope);
    this.#signals ??= new SignalDescriptors(this.#app.workspace.workspaceRoot, scopes, {
      onUnread: (reason) =>
        this.#app.logger.warn(
          `[client-runtime] ${reason}, so each of their pieces reads its signal again: a slower build of the same pages. Run \`akan sync ${this.#app.name}\` if their generated files are from an earlier release.`,
        ),
    });
    return this.#signals.pluginOf((absPath) => routeRuntime.takenFromPieces(absPath));
  }
}
