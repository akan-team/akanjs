import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { akanjsFileOf } from "../workspace/akanjsFile";
import type { BaseDevEnv, PackageJson } from "../workspace/types";

export class InstalledAkanjs {
  static #besideCli: PackageJson | null = null;

  static of({ workspaceRoot = process.cwd() }: BaseDevEnv): PackageJson {
    const file = akanjsFileOf(workspaceRoot, "akanjs/package.json");
    return file ? (JSON.parse(fs.readFileSync(file, "utf8")) as PackageJson) : InstalledAkanjs.besideCli();
  }

  static besideCli(): PackageJson {
    if (InstalledAkanjs.#besideCli) return InstalledAkanjs.#besideCli;
    const sourceDir = path.dirname(fileURLToPath(import.meta.url));
    const packageJsonPaths = [
      path.join(sourceDir, "../../../akanjs/package.json"),
      path.join(process.cwd(), "pkgs/akanjs/package.json"),
      path.join(path.dirname(Bun.main), "node_modules/akanjs/package.json"),
    ];
    try {
      packageJsonPaths.unshift(Bun.resolveSync("akanjs/package.json", sourceDir));
    } catch {
      // Monorepo source execution usually resolves Akan packages through tsconfig paths, not node_modules.
    }
    for (const packageJsonPath of packageJsonPaths) {
      try {
        InstalledAkanjs.#besideCli = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as PackageJson;
        return InstalledAkanjs.#besideCli;
      } catch {
        // Try the next known layout: source package first, bundled CLI package second.
      }
    }
    InstalledAkanjs.#besideCli = {
      name: "akanjs",
      version: "0.0.0",
      description: "akanjs",
      dependencies: {},
    };
    return InstalledAkanjs.#besideCli;
  }
}
