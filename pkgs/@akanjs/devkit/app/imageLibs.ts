import path from "node:path";
import { AppWorkerPath } from "akanjs/server/appWorkerPath";
import type { AkanAppConfig } from "../akanConfig/akanConfig";
import type { ImageParts, LibImageParts } from "../akanConfig/imageParts";
import type { App } from "../command";

//* A lib declares packages and docker steps for the apps that use it. The bundles leave every lib's packages external,
//* so one the app does not use still counts while a bundle imports a package that lib alone declares.
export class ImageLibs {
  private constructor(
    readonly parts: ImageParts,
    readonly leftOut: readonly LibImageParts[],
  ) {}

  //? Without a scan nothing says which libs the app uses, and an image short of a package does not start.
  static async of(app: App, config: AkanAppConfig): Promise<ImageLibs> {
    const used = app.getScanInfo({ allowEmpty: true })?.getLibs();
    const unused = used ? config.libImageParts.filter(({ lib }) => !used.includes(lib)) : [];
    const own = config.imageWithout(unused.map(({ lib }) => lib));
    const asked = unused.flatMap(({ externalLibs }) => externalLibs).filter((name) => !own.externalLibs.includes(name));
    const imported = await ImageLibs.#importedIn(app.dist.cwdPath, [...new Set(asked)]);
    const leftOut = unused.filter(({ externalLibs }) => !externalLibs.some((name) => imported.has(name)));
    return new ImageLibs(config.imageWithout(leftOut.map(({ lib }) => lib)), leftOut);
  }

  /** One line for each lib whose parts are left out, for whoever counted on them. */
  notices(appName: string): string[] {
    const { docker, externalLibs: installed } = this.parts;
    return this.leftOut.flatMap(({ lib, externalLibs, docker: { preRuns, installRuns, postRuns } }) => {
      const steps = typeof docker === "string" ? 0 : preRuns.length + installRuns.length + postRuns.length;
      const left = [
        ...externalLibs.filter((name) => !installed.includes(name)),
        ...(steps ? [`${steps} docker step${steps === 1 ? "" : "s"}`] : []),
      ];
      return left.length
        ? [
            `The image leaves out what libs/${lib} declares for one (${left.join(", ")}), as apps/${appName} does not use the lib; what it needs all the same goes in apps/${appName}/akan.config.ts.`,
          ]
        : [];
    });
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
