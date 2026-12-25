import path from "node:path";
import type { App } from "../command";
import { bundleDefine } from "./bundleDefine";

export const ARTIFACT_DIRNAME = ".akan/artifact";

type RenderEnv = "ssr" | "csr";

export class BuildTarget {
  static production(app: App): BuildTarget {
    return new BuildTarget(app, true);
  }

  static dev(app: App): BuildTarget {
    return new BuildTarget(app, false);
  }

  static artifactDirOf(outDir: string): string {
    return path.join(outDir, ARTIFACT_DIRNAME);
  }

  readonly production: boolean;
  //? Bun 1.5 builds for production unless told: this picks the dev JSX runtime where NODE_ENV names neither build ("test").
  readonly development: boolean;
  readonly minify: boolean;
  readonly outDir: string;
  readonly artifactDir: string;
  //? A package's `default` export can pick its build by NODE_ENV at run time (Lexical), which keeps every export of
  //? that build; its `production` export is the build itself, so what a page leaves unused is dropped.
  readonly conditions: string[];
  readonly #app: App;
  readonly #define = new Map<RenderEnv, Record<string, string>>();

  private constructor(app: App, production: boolean) {
    this.#app = app;
    this.production = production;
    this.development = !production;
    this.minify = production;
    this.outDir = production ? app.dist.cwdPath : app.cwdPath;
    this.artifactDir = BuildTarget.artifactDirOf(this.outDir);
    this.conditions = production ? ["production"] : [];
  }

  get workspaceRoot(): string {
    return this.#app.workspace.workspaceRoot;
  }

  define(renderEnv: RenderEnv): Record<string, string> {
    let define = this.#define.get(renderEnv);
    if (!define) {
      define = bundleDefine(this.#app.getPublicEnv(), this.production, renderEnv);
      this.#define.set(renderEnv, define);
    }
    return define;
  }
}
