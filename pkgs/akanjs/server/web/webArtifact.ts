import fs from "node:fs";
import path from "node:path";
import { getEnv } from "akanjs/base";
import { DEFAULT_AKAN_I18N, type Logger, resolveSubRouteHosts } from "akanjs/common";
import { DictionaryPart } from "../../client/dictionaryPart";
import { type Dictionary, TranslatorState } from "../../client/translatorState";
import type { BaseBuildArtifact } from "../buildArtifact";
import type { SsrManifest } from "../shared/ssrTypes";

type RoutedArtifact = Partial<Pick<BaseBuildArtifact, "domains" | "subRoutes" | "basePaths">>;

export interface WebArtifactRouting {
  subRoutes: Record<string, string[]>;
  ignoredBasePaths: string[];
  hosts: string[];
}

export interface WebArtifactSite extends WebArtifactRouting {
  artifactDir: string;
  artifact: BaseBuildArtifact;
}

export class WebArtifact {
  static readonly fileName = "base-artifact.json";
  static readonly #warnedIgnoredBasePaths = new Set<string>();

  static dir(): string {
    const localArtifactDir = path.join(process.cwd(), ".akan", "artifact");
    if (fs.existsSync(path.join(localArtifactDir, WebArtifact.fileName))) return localArtifactDir;
    return path.join(process.cwd(), "apps", getEnv().appName, ".akan", "artifact");
  }

  static written(artifactDir: string = WebArtifact.dir()): boolean {
    return fs.existsSync(path.join(artifactDir, WebArtifact.fileName));
  }

  static async load(artifactDir: string = WebArtifact.dir()): Promise<WebArtifactSite | null> {
    const file = Bun.file(path.join(artifactDir, WebArtifact.fileName));
    if (!(await file.exists())) return null;
    const artifact = WebArtifact.normalize((await file.json()) as BaseBuildArtifact, artifactDir);
    return { artifactDir, artifact, ...WebArtifact.routingOf(artifact) };
  }

  static routing(
    artifactDir: string = WebArtifact.dir(),
    subRouteHostsEnv: string | undefined = process.env.AKAN_SUB_ROUTE_HOSTS,
  ): WebArtifactRouting | null {
    try {
      const artifact = JSON.parse(fs.readFileSync(path.join(artifactDir, WebArtifact.fileName), "utf8"));
      return WebArtifact.routingOf(artifact as RoutedArtifact, subRouteHostsEnv);
    } catch {
      return null;
    }
  }

  static routingOf(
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
    if (!list || WebArtifact.#warnedIgnoredBasePaths.has(list)) return;
    WebArtifact.#warnedIgnoredBasePaths.add(list);
    logger.warn(`AKAN_SUB_ROUTE_HOSTS names basePaths this build does not serve, ignoring: ${list}`);
  }

  static csrDir(artifactDir: string): string {
    const localCsrDir = path.join(process.cwd(), "csr");
    return fs.existsSync(localCsrDir) ? localCsrDir : path.join(artifactDir, "csr");
  }

  static publicDir(appDir: string = process.env.AKAN_APP_DIR ?? path.dirname(Bun.main)): string {
    return path.join(appDir, "public");
  }

  static normalize(artifact: BaseBuildArtifact, artifactDir: string): BaseBuildArtifact {
    const normalizedArtifactDir = path.resolve(artifactDir);
    const pagesBundlePath = WebArtifact.#resolveArtifactPath(artifact.pagesBundlePath, normalizedArtifactDir);
    return {
      ...artifact,
      cssAssets: artifact.cssAssets ?? {},
      dictAssets: artifact.dictAssets ?? {},
      pagesBundlePath,
      rscRuntimeSsrManifest: artifact.rscRuntimeSsrManifest
        ? WebArtifact.#normalizeSsrManifest(artifact.rscRuntimeSsrManifest, normalizedArtifactDir)
        : undefined,
      i18n: artifact.i18n ?? DEFAULT_AKAN_I18N,
    };
  }

  static async loadCssBytesByUrl(
    artifact: BaseBuildArtifact,
    artifactDir: string,
  ): Promise<Record<string, Uint8Array>> {
    const normalizedArtifactDir = path.resolve(artifactDir);
    return Object.fromEntries(
      await Promise.all(
        Object.values(artifact.cssAssets ?? {}).map(async (asset) => [
          asset.cssUrl,
          await Bun.file(path.join(normalizedArtifactDir, asset.cssRelPath)).bytes(),
        ]),
      ),
    );
  }

  //? Fizz renders client components here, so it holds every part merged and knows each part's URL to preload.
  static async seedDictionaries(artifact: BaseBuildArtifact, artifactDir: string): Promise<void> {
    const normalizedArtifactDir = path.resolve(artifactDir);
    const importDictionary = async (relPath: string) =>
      (await import(path.join(normalizedArtifactDir, relPath))) as { lang: string; default: Dictionary };
    await Promise.all(
      Object.values(artifact.dictAssets ?? {}).map(async (asset) => {
        const [{ lang, default: dictionary }, parts] = await Promise.all([
          importDictionary(asset.relPath),
          Promise.all(
            Object.entries(asset.parts ?? {}).map(async ([name, part]) => ({
              name,
              url: part.url,
              dictionary: (await importDictionary(part.relPath)).default,
            })),
          ),
        ]);
        const partUrls = parts.length ? Object.fromEntries(parts.map((part) => [part.name, part.url])) : undefined;
        TranslatorState.replace(lang, dictionary, partUrls);
        for (const part of parts) DictionaryPart.merge(lang, part.url, part.dictionary, dictionary);
      }),
    );
  }

  static #normalizeSsrManifest(ssrManifest: SsrManifest, artifactDir: string): SsrManifest {
    return {
      ...ssrManifest,
      moduleMap: Object.fromEntries(
        Object.entries(ssrManifest.moduleMap).map(([entryUrl, byName]) => [
          entryUrl,
          Object.fromEntries(
            Object.entries(byName).map(([name, entry]) => [
              name,
              {
                ...entry,
                id: WebArtifact.#resolveArtifactPath(entry.id, artifactDir),
                chunks: entry.chunks.map((chunk) => WebArtifact.#resolveArtifactPath(chunk, artifactDir)),
              },
            ]),
          ),
        ]),
      ),
    };
  }

  static #resolveArtifactPath(artifactPath: string, artifactDir: string): string {
    if (!path.isAbsolute(artifactPath)) return path.resolve(artifactDir, artifactPath);
    if (fs.existsSync(artifactPath)) return artifactPath;

    const marker = `${path.sep}.akan${path.sep}artifact${path.sep}`;
    const markerIndex = artifactPath.lastIndexOf(marker);
    if (markerIndex >= 0) {
      const rel = artifactPath.slice(markerIndex + marker.length);
      return path.resolve(artifactDir, rel);
    }

    return path.resolve(artifactDir, "server", path.basename(artifactPath));
  }
}
