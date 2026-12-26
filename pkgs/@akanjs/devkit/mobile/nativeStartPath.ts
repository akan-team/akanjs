import type { ResolvedMobileTarget } from "./mobileTarget";

export class NativeStartPath {
  /** The first page of a dev build, the target's home as a release bundle opens it; the dev server answers the CSR
   * shell only for `?csr=true`, under a locale, and `akanMobileLang=device` has the page swap `lang` for the device's. */
  static of({ name, config }: ResolvedMobileTarget, lang: string, indexPath: string | undefined) {
    const basePath = config.basePath?.replace(/^\/+|\/+$/g, "");
    const [indexHref = "", hash = ""] = (indexPath ?? "").split("#");
    const [indexPathname = "", query = ""] = indexHref.split("?");
    const params = new URLSearchParams(query);
    params.set("csr", "true");
    params.set("akanMobileTarget", name);
    params.set("akanMobileLang", "device");
    if (basePath) params.set("akanMobileBasePath", basePath);
    if (indexPath) params.set("akanMobileIndexPath", indexPath);
    if (config.incoming) params.set("akanMobileIncomingPage", config.incoming.page);
    const home = [lang, basePath, indexPathname]
      .flatMap((part) => (part ?? "").split("/"))
      .filter((segment) => segment.length > 0);
    return `/${home.join("/")}?${params}${hash ? `#${hash}` : ""}`;
  }
}
