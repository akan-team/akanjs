import path from "node:path";
import { AppWorkerPath } from "akanjs/server/appWorkerPath";
import type { AkanAppConfig } from "../akanConfig/akanConfig";
import type { ImageParts, LibImageParts } from "../akanConfig/imageParts";
import type { App } from "../command";

interface SpareParts {
  lib: string;
  packages: string[];
  steps: number;
}

const counted = (count: number, noun: string) => (count ? [`${count} ${noun}${count === 1 ? "" : "s"}`] : []);

//* The bundles leave every lib's packages external, so a lib the app does not use still counts while a bundle imports a
//* package that lib alone declares.
export class ImageLibs {
  private constructor(
    readonly parts: ImageParts,
    readonly spare: readonly SpareParts[],
  ) {}

  static async of(app: App, config: AkanAppConfig): Promise<ImageLibs> {
    const { imageParts } = config;
    //? Without a scan nothing says which libs the app uses, and an image short of a package does not start.
    const used = app.getScanInfo({ allowEmpty: true })?.getLibs();
    const unused = used ? imageParts.libs.filter(({ lib }) => !used.includes(lib)) : [];
    //? A Dockerfile string has no room for the setting.
    if (!unused.length || typeof config.docker === "string") return new ImageLibs(config, []);
    const own = imageParts.without(unused.map(({ lib }) => lib));
    const asked = unused.flatMap(({ externalLibs }) => externalLibs).filter((name) => !own.externalLibs.includes(name));
    const imported = await ImageLibs.#importedIn(app.dist.cwdPath, [...new Set(asked)]);
    const spare = unused.filter(({ externalLibs }) => !externalLibs.some((name) => imported.has(name)));
    const narrowed = imageParts.without(spare.map(({ lib }) => lib));
    return new ImageLibs(
      imageParts.usedLibsOnly ? narrowed : config,
      spare.flatMap((lib) => ImageLibs.#sparePartsOf(lib, narrowed)),
    );
  }

  notices(appName: string, { usedLibsOnly }: { usedLibsOnly: boolean }): string[] {
    if (usedLibsOnly)
      return this.spare.map(
        ({ lib, packages, steps }) =>
          `The image leaves out what libs/${lib} declares for one (${[...packages, ...counted(steps, "docker step")].join(", ")}), as apps/${appName} does not use the lib; what it needs all the same goes in apps/${appName}/akan.config.ts.`,
      );
    if (!this.spare.length) return [];
    const declared = this.spare.map(
      ({ lib, packages, steps }) =>
        `libs/${lib} declares ${[...counted(packages.length, "package"), ...counted(steps, "docker step")].join(" and ")}`,
    );
    return [
      `${declared.join(", ")} that apps/${appName} does not use; \`docker: { libs: "used" }\` leaves them out of the image. Check first that the app runs none of the programs they install.`,
    ];
  }

  static #sparePartsOf({ lib, externalLibs, docker }: LibImageParts, narrowed: ImageParts): SpareParts[] {
    const packages = externalLibs.filter((name) => !narrowed.externalLibs.includes(name));
    const images = [narrowed.docker, ...Object.values(narrowed.dockerVariants)].filter(
      (image) => typeof image !== "string",
    );
    const steps = (["preRuns", "installRuns", "postRuns"] as const).flatMap((stage) =>
      docker[stage].filter((run) => images.some((image) => !image[stage].some((kept) => Bun.deepEquals(kept, run)))),
    ).length;
    return packages.length || steps ? [{ lib, packages, steps }] : [];
  }

  static async #importedIn(dist: string, names: string[]): Promise<Set<string>> {
    const imported = new Set<string>();
    if (!names.length) return imported;
    const quoted = names.map((name) => ({
      name,
      pattern: new RegExp(`["'\`]${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/[^"'\`\\s]*)?["'\`]`),
    }));
    const patterns = ["*.js", `${AppWorkerPath.dir}/**/*.js`, ".akan/artifact/server/**/*.js"];
    const files = await Promise.all(
      patterns.map(
        async (pattern) => await Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: dist, dot: true })).catch(() => []),
      ),
    );
    for (const file of files.flat()) {
      const text = await Bun.file(path.join(dist, file)).text();
      for (const { name, pattern } of quoted) if (!imported.has(name) && pattern.test(text)) imported.add(name);
      if (imported.size === names.length) break;
    }
    return imported;
  }
}
