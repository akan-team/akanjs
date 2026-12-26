import { RouteClientCache } from "../artifact";
import type { BaseBuildArtifact } from "../buildArtifact";
import { defaultAkanImageConfig } from "../imageConfig";
import { WebRouteContext } from "./webRouteContext";

/** A production route context over `patterns`, with a host for each base path in `subRoutes`. */
export const routeContextOf = (patterns: string[], subRoutes: Record<string, string[]> = {}): WebRouteContext => {
  const artifact: BaseBuildArtifact = {
    rscClientUrl: "/_akan/rsc-client.js",
    vendorMap: {},
    pagesBundlePath: "/tmp/akan-test-pages.js",
    pagesBundleBuildId: 1,
    cssAssets: {},
    domains: [],
    subRoutes,
    basePaths: Object.keys(subRoutes),
    branches: [],
    i18n: { defaultLocale: "en", locales: ["en", "ko"] },
    imageConfig: defaultAkanImageConfig,
  };
  return new WebRouteContext({
    artifact,
    prodMode: true,
    renderState: { buildId: 0, cssAssets: {}, cssBytesByUrl: {}, dictionaryStamp: "" },
    subRoutes,
    seedIndex: {
      entries: patterns.map((pattern) => ({ routeId: pattern, pattern, seeds: [] })),
      globalLayoutFiles: [],
    },
    routeCache: new RouteClientCache({ buildRoute: async () => Promise.reject(new Error("not built")) }),
    hub: () => null,
  });
};
