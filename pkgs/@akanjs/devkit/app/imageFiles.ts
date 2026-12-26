import { toError } from "akanjs/common";
import { BUILD_ENV_FILE } from "akanjs/server/lifecycle/buildEnv";
import { EnvProfile } from "akanjs/server/lifecycle/envProfile";
import { SecretEnv } from "akanjs/server/lifecycle/secretEnv";
import { AkanBin } from "../akanConfig/akanBin";
import { DOCKER_IGNORED, DOCKER_VARIANT_FILE_PREFIX } from "../akanConfig/dockerImage";
import { ImageLibs } from "../akanConfig/imageLibs";
import { ProductionLockfile } from "../akanConfig/productionLockfile";
import type { App } from "../command";
import type { PackageJson } from "../workspace/types";
import { AppBin } from "./appBin";
import { BuildInfo } from "./buildInfo";

export class ImageFiles {
  readonly #app: App;
  readonly #environment?: string;

  constructor(app: App, environment?: string) {
    this.#app = app;
    this.#environment = environment;
  }

  async write(secretEnvList: Record<string, string>) {
    const akanConfig = await this.#app.getConfig();
    const environment = this.#environment ?? akanConfig.baseDevEnv.env;
    const image = await ImageLibs.of(this.#app, akanConfig);
    for (const notice of image.notices(this.#app.name, akanConfig.imageParts)) this.#app.logger.info(notice);
    const packageJson = akanConfig.getProductionPackageJson({}, image.parts);
    const lockfile = await this.#pruneLockfile(packageJson);
    const env = { ...akanConfig.getProductionEnv(environment), ...secretEnvList };
    const carried = await new AppBin(this.#app, akanConfig).stageImage(this.#app.dist.cwdPath);
    if (carried.length)
      this.#app.logger.info(
        typeof akanConfig.docker === "string"
          ? `The build carries ${carried.join(", ")} in ${AppBin.dir}/<TARGETARCH>/; apps/${this.#app.name}/akan.config.ts writes its own Dockerfile, which puts that folder on PATH itself (ENV PATH=${AkanBin.imagePath(AppBin.dir)}).`
          : `The image carries ${carried.join(", ")} from bin, first on its PATH.`,
      );
    const imageParts = {
      parts: image.parts,
      lockfile: lockfile !== null,
      env: { ...(carried.length ? { PATH: AkanBin.imagePath(AppBin.dir) } : {}), ...env },
    };
    const dockerfile = akanConfig.dockerfileFor(environment, imageParts);
    const variants = Object.keys(akanConfig.dockerVariants);
    const { dist } = this.#app;
    const silent = { silent: true };
    await Promise.all([
      dist.writeJson("package.json", packageJson, silent),
      dist.writeJson(BUILD_ENV_FILE, env, silent),
      ...(lockfile !== null
        ? [dist.writeFile(`${dist.cwdPath}/${ProductionLockfile.fileName}`, lockfile, silent)]
        : []),
      dist.writeFile(`${dist.cwdPath}/Dockerfile`, dockerfile, silent),
      ...variants.map((variant) =>
        dist.writeFile(
          `${dist.cwdPath}/${DOCKER_VARIANT_FILE_PREFIX}${variant}`,
          akanConfig.dockerfileFor(environment, {
            ...imageParts,
            //? A variant on a profile reads none of the names, so its Dockerfile asks a deployment for none.
            ...(EnvProfile.key in akanConfig.dockerVariants[variant].env
              ? { env: Object.fromEntries(Object.entries(imageParts.env).filter(([key]) => key !== SecretEnv.listKey)) }
              : {}),
            variant,
          }),
          silent,
        ),
      ),
      //? A build run by hand writes its database beside main.js, and `COPY . .` would carry it into the image.
      dist.writeFile(`${dist.cwdPath}/.dockerignore`, `${DOCKER_IGNORED.join("\n")}\n`, silent),
      dist.writeJson("akan.build.json", BuildInfo.of(this.#app, akanConfig.akanVersion), silent),
    ]);
  }

  async #pruneLockfile(packageJson: PackageJson): Promise<string | null> {
    try {
      return await ProductionLockfile.prune(this.#app.workspace.workspaceRoot, packageJson);
    } catch (error) {
      this.#app.logger.warn(
        `The image installs its dependencies unlocked, at the newest versions package.json allows: ${toError(error).message}`,
      );
      return null;
    }
  }
}
