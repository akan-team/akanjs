import { CsrDevRegistry } from "./csrDevRegistry";
import type { CsrDevRuntimeHost } from "./csrDevRuntimeTypes";

export const installCsrDevRuntime = (host: CsrDevRuntimeHost): void => {
  if (host.__akan) return;
  host.__akan = new CsrDevRegistry(host);
};
