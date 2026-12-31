import type { BaseBuildArtifact } from "../buildArtifact";
import type { HttpRoutes } from "../routeTypes";

const APPLE_APP_SITE_ASSOCIATION_PATH = "/.well-known/apple-app-site-association";
const ANDROID_ASSET_LINKS_PATH = "/.well-known/assetlinks.json";

interface WellKnownRoutesOptions {
  prodMode: boolean;
  publicFile: (req: Request, url: URL) => Promise<Response | null>;
}

export class WellKnownRoutes {
  static build(artifact: BaseBuildArtifact, { prodMode, publicFile }: WellKnownRoutesOptions): HttpRoutes {
    const publicFileOf = async (req: Request) =>
      (await publicFile(req, new URL(req.url))) ??
      new Response("Not Found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    const associationOf = (pathname: string) =>
      WellKnownRoutes.#deepLinkAssociationResponse(pathname, artifact, {
        cacheControl: prodMode ? "public, max-age=3600" : "no-store",
      });
    return {
      [APPLE_APP_SITE_ASSOCIATION_PATH]: (req) => associationOf(APPLE_APP_SITE_ASSOCIATION_PATH) ?? publicFileOf(req),
      [ANDROID_ASSET_LINKS_PATH]: (req) => associationOf(ANDROID_ASSET_LINKS_PATH) ?? publicFileOf(req),
      // Machines fetch these (Chrome asks for com.chrome.devtools.json on every DevTools load): no SSR 404 render.
      // Exact well-known routes (deep links, MCP OAuth metadata) still win — Bun matches static before wildcard.
      "/.well-known/*": publicFileOf,
    };
  }

  static #deepLinkAssociationResponse(
    pathname: string,
    artifact: BaseBuildArtifact,
    { cacheControl }: { cacheControl: string },
  ) {
    const associations = artifact.deepLinkAssociations ?? [];
    //? A debug build installs under its app id + ".debug" on both platforms; only a non-main server vouches for it.
    const idSuffixes = process.env.AKAN_PUBLIC_ENV === "main" ? [""] : ["", ".debug"];
    if (pathname === APPLE_APP_SITE_ASSOCIATION_PATH) {
      const details = associations
        .filter((association) => association.domains.length > 0 && association.iosTeamId && association.iosAppId)
        .map((association) => ({
          appIDs: idSuffixes.map((suffix) => `${association.iosTeamId}.${association.iosAppId}${suffix}`),
          components: [{ "/": "/*" }],
        }));
      if (details.length === 0) return null;
      return WellKnownRoutes.#jsonResponse({ applinks: { apps: [], details } }, cacheControl);
    }
    const assetLinks = associations
      .filter(
        (association) =>
          association.domains.length > 0 &&
          !!association.androidAppId &&
          (association.androidSha256CertFingerprints?.length ?? 0) > 0,
      )
      .flatMap((association) =>
        idSuffixes.map((suffix) => ({
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: `${association.androidAppId}${suffix}`,
            sha256_cert_fingerprints: association.androidSha256CertFingerprints,
          },
        })),
      );
    if (assetLinks.length === 0) return null;
    return WellKnownRoutes.#jsonResponse(assetLinks, cacheControl);
  }

  static #jsonResponse(body: unknown, cacheControl: string) {
    return new Response(JSON.stringify(body, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": cacheControl,
      },
    });
  }
}
