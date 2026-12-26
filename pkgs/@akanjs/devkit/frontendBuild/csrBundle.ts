import type { App } from "../command";
import { type BarrelImportsPluginOptions, createBarrelImportsPlugin } from "../transforms/barrelImportsPlugin";
import { createBrowserDirnamePlugin } from "../transforms/browserDirnamePlugin";
import { DateLocales } from "../transforms/dateLocales";
import { RuntimeImports } from "../transforms/runtimeImports";
import { SideEffectImportOrder } from "../transforms/sideEffectImportOrder";
import type { BuildTarget } from "./buildTarget";
import { PagesBundleBuilder } from "./pagesBundleBuilder";
import { ZonedDates } from "./zonedDates";

export class CsrBundle {
  //? No `env` option: Bun inlines the `.env` it read at process start over `define`, so a native build's `--env` lost.
  static options(target: BuildTarget, optimizeImports: string[] = []) {
    return {
      target: "browser" as const,
      splitting: false,
      minify: true,
      define: target.define("csr"),
      development: target.development,
      conditions: target.conditions,
      optimizeImports,
      // A raw `.css` in the route graph is Tailwind source; the base artifact's compiled sheet is the only stylesheet.
      plugins: [
        DateLocales.plugin(),
        ZonedDates.plugin(target.workspaceRoot),
        RuntimeImports.plugin(target),
        PagesBundleBuilder.createCssStubPlugin(),
        createBrowserDirnamePlugin(),
        SideEffectImportOrder.plugin(),
      ],
    };
  }

  //? Whole, the akanjs/ui barrel bundles every component and the optional peers (react-icons) they import, an app or lib
  //? client barrel every module's UI, and a module's object (`Memo`) every screen of it for the one a page names.
  static async barrelImportsPlugin(
    app: App,
    target: BuildTarget,
    options: Pick<BarrelImportsPluginOptions, "pipeAfter" | "stores"> = {},
  ) {
    return await createBarrelImportsPlugin(app, { ...options, inParts: target.production });
  }
}
