import type { DevPageScripts } from "../web/webRouteContext";
import { HMR_CLIENT_SCRIPT } from "./clientScript";
import { CSR_DEV_RUNTIME_SCRIPT } from "./csrDevRuntime";
import type { CsrDevShell } from "./csrDevShell";
import { SsrDevShim } from "./ssrDevShim";

//? A save to a browser runtime's source restarts the backend, never reaching a tab: only this tells it to reload.
const HMR_RUNTIME = Bun.hash(
  [HMR_CLIENT_SCRIPT, CSR_DEV_RUNTIME_SCRIPT, SsrDevShim.script(null, [])].join("\n"),
).toString(36);
const STAMPED_CLIENT_SCRIPT = `self.__AKAN_HMR_RUNTIME__=${JSON.stringify(HMR_RUNTIME)};${HMR_CLIENT_SCRIPT}`;

export class HmrPageScripts implements DevPageScripts {
  readonly runtime = HMR_RUNTIME;
  readonly #ssrShell: CsrDevShell;

  constructor(ssrShell: CsrDevShell) {
    this.#ssrShell = ssrShell;
  }

  hmrClientScript(): string {
    return STAMPED_CLIENT_SCRIPT;
  }

  async ssrDevShim(vendorIds: string[]): Promise<string> {
    return SsrDevShim.script(await this.#ssrShell.readManifest(), vendorIds);
  }
}
