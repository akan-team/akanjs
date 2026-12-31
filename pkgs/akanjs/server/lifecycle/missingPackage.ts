import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";

//* Bun says "Cannot find module" and "Could not resolve" of a package that is not there and of a wrong path into one that
//* is, and "Maybe you need to "bun install"?" of either: only the disk tells them apart.
/** @internal */
export class MissingPackage {
  static readonly #named =
    /(?:Could not resolve: "|Cannot find (?:package|module) ')((?:@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*)(?=["'/])/gi;
  static readonly #aliases = ["@apps/", "@libs/"];

  /** The packages whose import failed a build or a boot, installed or not. */
  static namesIn(message: string): string[] {
    const names = [...message.matchAll(MissingPackage.#named)].flatMap(([, name]) => (name ? [name] : []));
    return [...new Set(names)].filter(
      (name) => !isBuiltin(name) && !MissingPackage.#aliases.some((alias) => name.startsWith(alias)),
    );
  }

  /** Those of them that no install has brought yet. */
  static in(message: string, workspaceRoot: string): string[] {
    return MissingPackage.namesIn(message).filter((name) => !MissingPackage.isInstalled(name, workspaceRoot));
  }

  static isInstalled(name: string, workspaceRoot: string): boolean {
    const root = path.resolve(workspaceRoot);
    const scopes = ["apps", "libs"].flatMap((folder) => {
      const dir = path.join(root, folder);
      return fs.existsSync(dir) ? fs.readdirSync(dir).map((scope) => path.join(dir, scope)) : [];
    });
    const around = [root];
    for (let dir = path.dirname(root); dir !== around.at(-1); dir = path.dirname(dir)) around.push(dir);
    const places = [...[...around, ...scopes].map((dir) => path.join(dir, "node_modules")), path.join(root, "pkgs")];
    return places.some((place) => fs.existsSync(path.join(place, name, "package.json")));
  }
}
