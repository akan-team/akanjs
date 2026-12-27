import { assetHeaders, builtFileCacheControl, missingAssetResponse } from "../assetHeaders";
import type { HttpRoutes } from "../routeTypes";
import { resolveStaticPath } from "../staticPath";
import { type BuiltFileRoot, BuiltFiles } from "./builtFiles";
import type { ImageOptimizer } from "./imageOptimizer";
import type { SharedClientFiles } from "./sharedClientFiles";
import { WebRouteContext } from "./webRouteContext";

interface WebAssetRoutesOptions {
  artifactDir: string;
  imageOptimizer: ImageOptimizer;
  sharedFiles?: Pick<SharedClientFiles, "answer"> | null;
}

export class WebAssetRoutes {
  static build(
    context: WebRouteContext,
    { artifactDir, imageOptimizer, sharedFiles = null }: WebAssetRoutesOptions,
  ): HttpRoutes {
    const { stats, prodMode } = context;
    const built = async (req: Request, root: BuiltFileRoot): Promise<Response> => {
      const { pathname } = new URL(req.url);
      const name = pathname.slice(`/_akan/${root}/`.length);
      const filePath = resolveStaticPath(`${artifactDir}/${root}`, name);
      const own = filePath
        ? await WebRouteContext.fileResponse(req, filePath, {
            ...BuiltFiles.headersOf(root, BuiltFiles.typeOf(root, filePath)),
            cacheControl: prodMode ? builtFileCacheControl(pathname) : "no-store",
          })
        : null;
      if (own && own.status !== 404) return own;
      return (await sharedFiles?.answer(req, root, name)) ?? missingAssetResponse();
    };
    return {
      "/_akan/client/*": (req) => {
        stats.staticAsset += 1;
        return built(req, "client");
      },
      "/_akan/styles/*": (req) => {
        stats.staticAsset += 1;
        const { pathname } = new URL(req.url);
        if (prodMode || !pathname.endsWith(".css")) return built(req, "styles");
        const cssBytes = context.renderState.cssBytesByUrl[pathname];
        if (!cssBytes) return missingAssetResponse();
        const headers = assetHeaders({
          contentType: "text/css; charset=utf-8",
          cacheControl: "no-store",
        });
        return new Response(
          cssBytes.buffer.slice(cssBytes.byteOffset, cssBytes.byteOffset + cssBytes.byteLength) as ArrayBuffer,
          { headers },
        );
      },
      "/_akan/fonts/*": (req) => {
        stats.staticAsset += 1;
        return built(req, "fonts");
      },
      "/_akan/dict/*": (req) => {
        stats.staticAsset += 1;
        return built(req, "dict");
      },
      "/_akan/image": (req) => {
        stats.image += 1;
        return imageOptimizer.handle(req);
      },
    };
  }
}
