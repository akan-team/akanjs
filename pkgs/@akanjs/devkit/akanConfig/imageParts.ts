import { resolveDocker, resolveDockerVariants } from "./dockerImage";
import type { DockerConfig, DockerImageConfig, DockerOption, LibDockerConfig } from "./types";

export interface LibImageParts {
  lib: string;
  externalLibs: string[];
  trustedDependencies: string[];
  docker: LibDockerConfig;
}

export interface ImageParts {
  externalLibs: string[];
  trustedDependencies: string[];
  docker: DockerConfig;
  dockerVariants: Record<string, DockerImageConfig>;
}

interface OwnImageParts {
  externalLibs: string[];
  trustedDependencies: string[];
  docker?: DockerOption;
}

export const imagePartsOf = (
  own: OwnImageParts,
  libs: { externalLibs: string[]; trustedDependencies?: string[]; docker: LibDockerConfig },
): ImageParts => ({
  externalLibs: [...new Set([...own.externalLibs, ...libs.externalLibs])],
  trustedDependencies: [...new Set([...own.trustedDependencies, ...(libs.trustedDependencies ?? [])])],
  docker: resolveDocker(own.docker, libs.docker),
  dockerVariants: resolveDockerVariants(own.docker, libs.docker),
});

export const mergeLibImageParts = (libs: readonly LibImageParts[]) => ({
  externalLibs: libs.flatMap(({ externalLibs }) => externalLibs),
  trustedDependencies: libs.flatMap(({ trustedDependencies }) => trustedDependencies),
  docker: {
    preRuns: libs.flatMap(({ docker }) => docker.preRuns),
    installRuns: libs.flatMap(({ docker }) => docker.installRuns),
    postRuns: libs.flatMap(({ docker }) => docker.postRuns),
  },
});

/** What an app and each lib of the workspace declare for the image, kept apart so a lib's can be left out. */
export class AppImageParts {
  readonly #own: OwnImageParts;
  readonly #libs: readonly LibImageParts[];

  constructor(own: OwnImageParts, libs: readonly LibImageParts[]) {
    this.#own = own;
    this.#libs = libs;
  }

  get libs(): readonly LibImageParts[] {
    return this.#libs;
  }

  get usedLibsOnly(): boolean {
    const { docker } = this.#own;
    return typeof docker === "object" && docker.libs === "used";
  }

  without(libs: readonly string[]): ImageParts {
    return imagePartsOf(this.#own, mergeLibImageParts(this.#libs.filter(({ lib }) => !libs.includes(lib))));
  }
}
