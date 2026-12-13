import fs from "node:fs";
import path from "node:path";
import { getEnv } from "akanjs/base";
import { type Logger, resolveSubRouteHosts } from "akanjs/common";
import type { BaseBuildArtifact } from "../buildArtifact";

type RoutedArtifact = Partial<Pick<BaseBuildArtifact, "domains" | "subRoutes" | "basePaths">>;

export interface WebArtifactRouting {
  subRoutes: Record<string, string[]>;
  ignoredBasePaths: string[];
  hosts: string[];
}

//? Apart from WebArtifact because the gateway process reads only this, and WebArtifact drags in the client dictionaries.
export class ArtifactRouting {
  static readonly fileName = "base-artifact.json";
  static readonly #warnedIgnoredBasePaths = new Set<string>();

  static dir(): string {
    const localArtifactDir = path.join(process.cwd(), ".akan", "artifact");
    if (fs.existsSync(path.join(localArtifactDir, ArtifactRouting.fileName))) return localArtifactDir;
    return path.join(process.cwd(), "apps", getEnv().appName, ".akan", "artifact");
  }

  static written(artifactDir: string = ArtifactRouting.dir()): boolean {
    return fs.existsSync(path.join(artifactDir, ArtifactRouting.fileName));
  }

  static read(
    artifactDir: string = ArtifactRouting.dir(),
    subRouteHostsEnv: string | undefined = process.env.AKAN_SUB_ROUTE_HOSTS,
  ): WebArtifactRouting | null {
    try {
      const artifact = JSON.parse(fs.readFileSync(path.join(artifactDir, ArtifactRouting.fileName), "utf8"));
      return ArtifactRouting.of(artifact as RoutedArtifact, subRouteHostsEnv);
    } catch {
      return null;
    }
  }

  static of(
    artifact: RoutedArtifact,
    subRouteHostsEnv: string | undefined = process.env.AKAN_SUB_ROUTE_HOSTS,
  ): WebArtifactRouting {
    const { subRoutes, ignoredBasePaths } = resolveSubRouteHosts({
      subRoutes: artifact.subRoutes ?? {},
      basePaths: artifact.basePaths ?? [],
      env: subRouteHostsEnv,
    });
    return {
      subRoutes,
      ignoredBasePaths,
      hosts: [...(artifact.domains ?? []), ...Object.values(subRoutes).flat()],
    };
  }

  static warnIgnoredBasePaths(logger: Logger, ignoredBasePaths: string[]) {
    const list = ignoredBasePaths.join(", ");
    if (!list || ArtifactRouting.#warnedIgnoredBasePaths.has(list)) return;
    ArtifactRouting.#warnedIgnoredBasePaths.add(list);
    logger.warn(`AKAN_SUB_ROUTE_HOSTS names basePaths this build does not serve, ignoring: ${list}`);
  }
}
