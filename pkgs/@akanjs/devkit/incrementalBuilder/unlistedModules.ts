import fs from "node:fs";
import path from "node:path";
import type { Logger } from "akanjs/common";
import { CodegenLock } from "../workspace/codegenLock";

interface UnlistedModulesOptions {
  workspaceRoot: string;
  logger: Pick<Logger, "warn">;
  settleMs?: number;
}

//* A module that comes with a checkout or a pull is in no list a sync writes (`lib/cnst.ts`, `lib/sig.ts`), so the app
//* runs as if it were not there and nothing fails until a request names it. Told as its files are seen.
export class UnlistedModules {
  static readonly #lists: Record<string, string> = {
    constant: "cnst",
    dictionary: "dict",
    document: "db",
    service: "srv",
    signal: "sig",
    store: "st",
  };
  static readonly #moduleFile =
    /^((?:apps|libs)\/([^/]+))\/lib\/((?:__scalar\/|_)?([^/_][^/]*)\/([^/.]+)\.(constant|dictionary|document|service|signal|store))\.ts$/;
  static readonly #moduleFiles = new Bun.Glob(`**/*.{${Object.keys(UnlistedModules.#lists).join(",")}}.ts`);
  readonly #workspaceRoot: string;
  readonly #logger: Pick<Logger, "warn">;
  readonly #settleMs: number;
  readonly #seen = new Set<string>();
  readonly #told = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor({ workspaceRoot, logger, settleMs = 2_000 }: UnlistedModulesOptions) {
    this.#workspaceRoot = workspaceRoot;
    this.#logger = logger;
    this.#settleMs = settleMs;
  }

  //? After a quiet moment: `akan create-module` writes a module's files first and its lists right after.
  note(files: Iterable<string>) {
    for (const file of files) if (UnlistedModules.#moduleFile.test(this.#relativeOf(file))) this.#seen.add(file);
    if (this.#seen.size === 0) return;
    if (this.#timer) clearTimeout(this.#timer);
    const failed = (error: unknown) => this.#logger.warn(`unlisted modules not checked: ${String(error)}`);
    this.#timer = setTimeout(() => void this.#tell().catch(failed), this.#settleMs);
  }

  /** What each scope holds already: a builder that starts after a pause or a changed config saw none of it come. */
  async noteAll(scopes: string[]) {
    for (const scope of scopes) {
      const libDir = path.join(scope, "lib");
      if (!fs.existsSync(libDir)) continue;
      this.note(await Array.fromAsync(UnlistedModules.#moduleFiles.scan({ cwd: libDir, absolute: true })));
    }
  }

  stop() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  async #tell() {
    this.#timer = null;
    const files = [...this.#seen];
    this.#seen.clear();
    await CodegenLock.run(this.#workspaceRoot, "unlisted-modules", async () => {
      for (const line of this.#hintsFor(files)) this.#logger.warn(line);
    });
  }

  #hintsFor(files: string[]): string[] {
    const missing = new Map<string, string[]>();
    for (const file of files.sort()) {
      const relative = this.#relativeOf(file);
      const [, scope = "", , specifier = "", folder, name, role = ""] =
        UnlistedModules.#moduleFile.exec(relative) ?? [];
      const list = path.join(this.#workspaceRoot, scope, "lib", `${UnlistedModules.#lists[role]}.ts`);
      const isUnlisted =
        folder === name &&
        fs.existsSync(file) &&
        fs.existsSync(list) &&
        !fs.readFileSync(list, "utf8").includes(`"./${specifier}"`);
      if (!isUnlisted) this.#told.delete(file);
      else if (!this.#told.has(file)) missing.set(scope, [...(missing.get(scope) ?? []), relative]);
    }
    return [...missing].map(([scope, relatives]) => {
      for (const relative of relatives) this.#told.add(path.join(this.#workspaceRoot, relative));
      const [first = "", ...rest] = relatives;
      const more = rest.length > 0 ? ` and ${rest.length} more` : "";
      const [is, it] = rest.length > 0 ? ["are", "them"] : ["is", "it"];
      return `${first}${more} ${is} in no generated list of ${scope}/lib, so the app runs without ${it}: run \`akan sync ${path.posix.basename(scope)}\`.`;
    });
  }

  #relativeOf(file: string) {
    return path.relative(this.#workspaceRoot, file).split(path.sep).join("/");
  }
}
