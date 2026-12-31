import { AkanError } from "akanjs/base";
import { RouteClientCache } from "../artifact";
import type { HttpRoutes } from "../routeTypes";
import { ImageOptimizer } from "./imageOptimizer";
import type { RscWorker } from "./rscWorkerHost";
import type { SharedClientFiles } from "./sharedClientFiles";
import { SharedFilesWorker } from "./sharedFilesWorker";
import { SharedLinkPage } from "./sharedLinkPage";
import type { StoredFiles } from "./storedFiles";
import { WebArtifact } from "./webArtifact";
import { WebAssetRoutes } from "./webAssetRoutes";
import type { WebRouteContext } from "./webRouteContext";
import { WebSiteFiles } from "./webSiteFiles";
import { WellKnownRoutes } from "./wellKnownRoutes";

interface WebSurfaceSite {
  artifactDir: string;
  rsc: RscWorker | null;
  csrDir?: string;
  publicDir?: string;
  storedFiles?: StoredFiles | null;
  sharedFiles?: SharedClientFiles | null;
}

export class WebSurfaceParts {
  readonly csrDir: string;
  readonly siteFiles: WebSiteFiles;
  readonly imageOptimizer: ImageOptimizer;
  readonly #context: WebRouteContext;
  readonly #artifactDir: string;
  readonly #sharedFiles: SharedClientFiles | null;

  constructor(
    context: WebRouteContext,
    {
      artifactDir,
      rsc,
      csrDir = WebArtifact.csrDir(artifactDir),
      publicDir = WebArtifact.publicDir(),
      storedFiles = null,
      sharedFiles = null,
    }: WebSurfaceSite,
  ) {
    this.#context = context;
    this.#artifactDir = artifactDir;
    this.#sharedFiles = sharedFiles;
    this.csrDir = csrDir;
    this.siteFiles = new WebSiteFiles(context, { rsc, publicDir });
    this.imageOptimizer = new ImageOptimizer({
      publicDir,
      cacheDir: WebArtifact.imageCacheDir(artifactDir),
      prodMode: context.prodMode,
      config: context.artifact.imageConfig,
      storedFiles,
    });
  }

  static prebuiltRoutes(describeMissing: (routeId: string) => string): RouteClientCache {
    return new RouteClientCache({
      buildRoute: async (routeId) => {
        throw new AkanError("artifactMissing", describeMissing(routeId));
      },
    });
  }

  assetRoutes(): HttpRoutes {
    return WebAssetRoutes.build(this.#context, {
      artifactDir: this.#artifactDir,
      imageOptimizer: this.imageOptimizer,
      sharedFiles: this.#sharedFiles,
    });
  }

  wellKnownRoutes(): HttpRoutes {
    const { artifact, prodMode } = this.#context;
    return WellKnownRoutes.build(artifact, {
      prodMode,
      publicFile: async (req, url) => await this.siteFiles.publicFile(req, url),
    });
  }

  /** What the server answers ahead of the site's own files and pages. */
  answer(req: Request, url: URL): Promise<Response> | Response | null {
    return this.#image(req, url) ?? SharedFilesWorker.answer(url) ?? SharedLinkPage.answer(req, url);
  }

  #image(req: Request, url: URL): Promise<Response> | null {
    if (!url.pathname.endsWith("/_akan/image")) return null;
    this.#context.stats.image += 1;
    return this.imageOptimizer.handle(req);
  }
}
