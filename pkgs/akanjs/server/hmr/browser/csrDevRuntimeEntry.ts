import { installCsrDevRuntime } from "./csrDevRuntime";
import type { CsrDevRuntimeHost } from "./csrDevRuntimeTypes";

installCsrDevRuntime(self as unknown as CsrDevRuntimeHost);
