import { BrowserScript } from "./browserScript";

export const CSR_DEV_RUNTIME_SCRIPT = await BrowserScript.build("csrDevRuntimeEntry.ts");
