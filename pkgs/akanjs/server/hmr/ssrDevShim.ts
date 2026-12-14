import type { SsrDevShimConfig } from "./browser/ssrDevShimTypes";
import { BrowserScript } from "./browserScript";
import { type CsrDevManifest, SSR_DEV_ROUTE_PREFIX } from "./csrDevManifest";
import { CSR_DEV_RUNTIME_SCRIPT } from "./csrDevRuntime";

//* The browser half of the SSR dev registry, appended to the page's classic bootstrap after the shared webpack shim.
//* It must run before RSDW's module init, which wraps `__webpack_require__.u` on whatever function is installed then.
//* A row's chunk `ssr-dev` boots the registry once (runtime, the import map's vendors, the vendor file, app.js); a row's
//* id `ssr-dev:<module>` is answered with that module's current exports on every call, so a payload fetched after a
//* patch gets the patched module. RSDW takes a pending thenable from an async row's require as "not loaded yet", which
//* is how a payload naming a module whose patch is still on its way waits for it.
const runtimeUrl = `${SSR_DEV_ROUTE_PREFIX}runtime.js?v=${Bun.hash(CSR_DEV_RUNTIME_SCRIPT).toString(36)}`;
const SHIM_BODY = await BrowserScript.build("ssrDevShimEntry.ts", {
  __AKAN_SSR_RUNTIME_URL__: JSON.stringify(runtimeUrl),
});

export class SsrDevShim {
  static readonly runtimeUrl = runtimeUrl;

  /** `vendors` are the import map's specifiers: the registry requires them as `vendor:<specifier>`, never compiles them. */
  static script(manifest: CsrDevManifest | null, vendors: string[]): string {
    const config: SsrDevShimConfig = {
      generation: manifest?.generation ?? 0,
      vendorFile: manifest?.vendorFile ?? null,
      epoch: manifest?.epoch ?? null,
      vendors,
    };
    return `(function (__AKAN_SSR_SHIM_CONFIG__) {\n${SHIM_BODY}\n})(${JSON.stringify(config)});`;
  }
}
