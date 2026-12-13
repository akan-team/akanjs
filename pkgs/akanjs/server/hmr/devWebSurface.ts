import { SSR_DEV_DIRNAME, SSR_DEV_ROUTE_PREFIX } from "./csrDevManifest";
import { CsrDevShell } from "./csrDevShell";
import { DevHmrController, type DevHmrControllerOptions } from "./devHmrController";
import { HmrPageScripts } from "./hmrPageScripts";

export class DevWebSurface {
  readonly hmr: DevHmrController;
  readonly csrShell: CsrDevShell;
  readonly ssrShell: CsrDevShell;
  readonly scripts: HmrPageScripts;

  constructor(options: DevHmrControllerOptions) {
    this.hmr = new DevHmrController(options);
    this.csrShell = new CsrDevShell(options.artifactDir);
    this.ssrShell = new CsrDevShell(options.artifactDir, {
      dirName: SSR_DEV_DIRNAME,
      routePrefix: SSR_DEV_ROUTE_PREFIX,
    });
    this.scripts = new HmrPageScripts(this.ssrShell);
  }
}
