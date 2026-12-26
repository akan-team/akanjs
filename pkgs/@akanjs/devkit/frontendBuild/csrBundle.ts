import type { App } from "../command";
import {
  type BarrelImportsPluginOptions,
  createBarrelImportsPlugin,
  workspaceBarrels,
} from "../transforms/barrelImportsPlugin";
import { createBrowserDirnamePlugin } from "../transforms/browserDirnamePlugin";
import { DateLocales } from "../transforms/dateLocales";
import { RuntimeImports } from "../transforms/runtimeImports";
import { SideEffectImportOrder } from "../transforms/sideEffectImportOrder";
import type { BuildTarget } from "./buildTarget";
import { PagesBundleBuilder } from "./pagesBundleBuilder";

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
        RuntimeImports.plugin(target),
        PagesBundleBuilder.createCssStubPlugin(),
        createBrowserDirnamePlugin(),
        SideEffectImportOrder.plugin(),
      ],
    };
  }

  //? Whole, the akanjs/ui barrel bundles every component and the optional peers (react-icons) they import, and an app or
  //? lib client barrel every module's UI.
  static async barrelImportsPlugin(app: App, options: Pick<BarrelImportsPluginOptions, "pipeAfter" | "stores"> = {}) {
    const barrels = ["akanjs/ui", ...workspaceBarrels((await app.getConfig()).barrelImports)];
    return await createBarrelImportsPlugin(app, { ...options, barrels });
  }
}
