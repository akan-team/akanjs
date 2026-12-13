import type { DevPageScripts } from "../web/webRouteContext";
import { HMR_CLIENT_SCRIPT } from "./clientScript";
import type { CsrDevShell } from "./csrDevShell";
import { SsrDevShim } from "./ssrDevShim";

export class HmrPageScripts implements DevPageScripts {
  readonly #ssrShell: CsrDevShell;

  constructor(ssrShell: CsrDevShell) {
    this.#ssrShell = ssrShell;
  }

  hmrClientScript(): string {
    return HMR_CLIENT_SCRIPT;
  }

  async ssrDevShim(vendorIds: string[]): Promise<string> {
    return SsrDevShim.script(await this.#ssrShell.readManifest(), vendorIds);
  }
}
