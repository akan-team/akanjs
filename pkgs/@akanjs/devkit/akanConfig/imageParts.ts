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

export const imagePartsOf = (
  own: { externalLibs: string[]; trustedDependencies: string[]; docker?: DockerOption },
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
