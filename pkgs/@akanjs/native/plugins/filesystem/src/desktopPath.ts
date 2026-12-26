// From a path a page names to its place on disk. Neither check can be left out: a ScopedPath comes only from `at`, which
// asks the call's scope, and a place on disk only from a ScopedPath, which follows symbolic links. The two classes stay
// unexported so that it holds.
//
// Symbolic links: a path is resolved with realpath and must stay inside the (resolved) base, the
// check tauri-plugins-workspace/plugins/fs/src/commands.rs:1606-1640 (is_forbidden) makes after
// following links. A dangling link is refused too, since creating a file through it would write
// wherever it points.
import type { Stats } from "node:fs";
import { lstat, mkdir, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError, scopePermits } from "../../../packages/core/src/index.ts";
import { makePrivateDir } from "../../../packages/desktop/src/paths.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { checkScope } from "./common.ts";
import type { BaseDirectory } from "./index.ts";

export type Dirs = Record<BaseDirectory, string>;

export interface DiskPath {
  path: string;
  /** Whether the whole path exists. */
  exists: boolean;
}

export const errno = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

export async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (errno(error) === "ENOENT" || errno(error) === "ENOTDIR") return null;
    throw error;
  }
}

/** Whether the volume of `dir` ignores case: the same folder answers under the other case of its name. */
async function caseInsensitive(dir: string): Promise<boolean> {
  const name = basename(dir);
  const flipped = name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase();
  if (flipped === name) return process.platform !== "linux"; // no letters to flip
  const [a, b] = await Promise.all([lstatOrNull(dir), lstatOrNull(join(dirname(dir), flipped))]);
  if (!a || !b) return false;
  return a.ino === 0 ? process.platform !== "linux" : a.ino === b.ino && a.dev === b.dev;
}

const inside = (rootPath: string, path: string) => path === rootPath || path.startsWith(rootPath + sep);
const escaped = (path: string) =>
  new AkanNativeError("PERMISSION_DENIED", `${path} leads outside its base directory through a symbolic link`);

class BaseFolders {
  readonly #dirsFor: (ctx: DesktopContext) => Dirs;
  readonly #roots = new Map<BaseDirectory, string>();
  readonly #folding = new Map<BaseDirectory, boolean>();
  #dirs: Dirs | null = null;

  constructor(dirsFor: (ctx: DesktopContext) => Dirs) {
    this.#dirsFor = dirsFor;
  }

  dirs(ctx: DesktopContext): Dirs {
    this.#dirs ??= this.#dirsFor(ctx);
    return this.#dirs;
  }

  /** The resolved base folder, created on first use. */
  async root(ctx: DesktopContext, base: BaseDirectory): Promise<string> {
    const dir = this.dirs(ctx)[base];
    let real = this.#roots.get(base);
    if (!real) {
      if (base === "temp") makePrivateDir(dir);
      else await mkdir(dir, { recursive: true });
      real = await realpath(dir);
      this.#roots.set(base, real);
      this.#folding.set(base, await caseInsensitive(real));
    }
    return real;
  }

  /**
   * Whether the base's volume ignores case (macOS and Windows by default; not Linux): then scopes
   * compare folded paths, so a deny of "secret/**" also keeps "Secret/…" out.
   */
  fold(base: BaseDirectory): boolean {
    return this.#folding.get(base) ?? false;
  }

  /**
   * The call's scope, on the spelled path (before anything is resolved). Before the base's volume
   * is known, the safe reading of both: allow compared exactly, deny folded.
   */
  checkSpelled(ctx: DesktopContext, base: BaseDirectory, segments: string[]): void {
    if (this.#folding.has(base)) return checkScope(ctx.scope, base, segments, this.fold(base));
    checkScope(ctx.scope, base, segments, false);
    checkScope(ctx.scope, base, segments, true);
  }
}

class ScopedPath {
  readonly base: BaseDirectory;
  readonly #segments: string[];
  readonly #ctx: DesktopContext;
  readonly #folders: BaseFolders;

  constructor(folders: BaseFolders, ctx: DesktopContext, base: BaseDirectory, segments: string[]) {
    folders.checkSpelled(ctx, base, segments);
    this.base = base;
    this.#segments = segments;
    this.#ctx = ctx;
    this.#folders = folders;
  }

  /** Where the path leads, its last segment followed too (read, write). */
  target(): Promise<DiskPath> {
    return this.#resolve(this.#segments, true);
  }

  /** The entry itself, a link not followed (remove, rename). */
  entry(): Promise<DiskPath> {
    return this.#resolve(this.#segments, false);
  }

  /** The folder the path is in. The call names no such path, so the scope is asked only of where a link takes it. */
  folder(): Promise<DiskPath> {
    return this.#resolve(this.#segments.slice(0, -1), true);
  }

  async requireFolder(shown: string): Promise<void> {
    const parent = await this.folder();
    if (!parent.exists) throw new AkanNativeError("NOT_FOUND", `the folder of ${shown} does not exist`);
    if (!(await stat(parent.path)).isDirectory()) throw invalidArgs(`the parent of ${shown} is not a folder`);
  }

  /** Whether the scope lets the call see the entry `name` of this folder. */
  shows(name: string): boolean {
    const { scope } = this.#ctx;
    const path = [...this.#segments, name].join("/");
    return !scope || scopePermits(scope, { base: this.base, path }, ["path"], [], this.#folders.fold(this.base));
  }

  /**
   * With a scope, what a recursive call reaches under a folder must be inside it as well: a copy or
   * move of "notes" must not carry a denied "notes/secret" along, nor remove it. `to`: where the
   * entries end up (copy, rename).
   */
  async checkTree(dir: string, to?: ScopedPath): Promise<void> {
    if (!this.#ctx.scope) return;
    for (const rel of await readdir(dir, { recursive: true })) {
      const parts = String(rel).split(sep).filter(Boolean);
      this.#checkInside(parts);
      if (to) to.#checkInside(parts);
    }
  }

  #checkInside(parts: string[]): void {
    checkScope(this.#ctx.scope, this.base, [...this.#segments, ...parts], this.#folders.fold(this.base));
  }

  async #resolve(segments: string[], follow: boolean): Promise<DiskPath> {
    const { scope } = this.#ctx;
    const rootPath = await this.#folders.root(this.#ctx, this.base);
    const shown = segments.join("/") || ".";
    const last = follow ? null : segments.at(-1);
    let current = join(rootPath, ...(follow ? segments : segments.slice(0, -1)));
    const rest: string[] = [];
    for (;;) {
      let real: string | null = null;
      try {
        real = await realpath(current);
      } catch (error) {
        if (errno(error) !== "ENOENT" && errno(error) !== "ENOTDIR") throw error;
        if (await lstatOrNull(current)) throw escaped(shown); // a dangling symbolic link
      }
      if (real !== null) {
        if (!inside(rootPath, real)) throw escaped(shown);
        const path = join(real, ...rest.reverse(), ...(last ? [last] : []));
        const exists = rest.length === 0 && (last ? (await lstatOrNull(path)) !== null : true);
        // PL-11: through a symbolic link the scope applies to the real location as well; the plugin
        // then uses exactly this path. (A name that differs only in case was checked folded.)
        if (scope) {
          const actual = relative(rootPath, path).split(sep).filter(Boolean);
          if (actual.join("/") !== segments.join("/"))
            checkScope(scope, this.base, actual, this.#folders.fold(this.base));
        }
        return { path, exists };
      }
      rest.push(basename(current));
      current = dirname(current);
    }
  }
}

export const createScopedPaths = (dirsFor: (ctx: DesktopContext) => Dirs) => {
  const folders = new BaseFolders(dirsFor);
  return {
    dirs: (ctx: DesktopContext) => folders.dirs(ctx),
    /** Throws NOT_ALLOWED for a path outside the call's scope. */
    at: (ctx: DesktopContext, base: BaseDirectory, segments: string[]) => new ScopedPath(folders, ctx, base, segments),
  };
};

export type ScopedPaths = ReturnType<typeof createScopedPaths>;
export type { ScopedPath };
