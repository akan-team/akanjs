import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { appendFile, cp, lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { base64ToBytes, bytesToBase64, checkFlag, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError, type FileRef } from "../../../packages/core/src/index.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import {
  BASES,
  checkBase,
  checkEncoding,
  checkPath,
  checkWriteSource,
  decodeUtf8,
  encodeUtf8,
  mimeFor,
  serialQueue,
  sortEntries,
} from "./common.ts";
import { createScopedPaths, type Dirs, errno, lstatOrNull, type ScopedPath, type ScopedPaths } from "./desktopPath.ts";
import type { BaseDirectory, DirEntry, EntryType, FileInfo } from "./index.ts";

const CODES: Record<string, AkanNativeError["code"]> = {
  ENOENT: "NOT_FOUND",
  EEXIST: "INVALID_ARGS",
  ENOTEMPTY: "INVALID_ARGS",
  EISDIR: "INVALID_ARGS",
  ENOTDIR: "INVALID_ARGS",
  EINVAL: "INVALID_ARGS",
  ENAMETOOLONG: "INVALID_ARGS",
  ELOOP: "INVALID_ARGS",
  EACCES: "PERMISSION_DENIED",
  EPERM: "PERMISSION_DENIED",
  EROFS: "PERMISSION_DENIED",
};

function mapError(error: unknown, base?: BaseDirectory): AkanNativeError {
  if (error instanceof AkanNativeError) return error;
  const code = (error as NodeJS.ErrnoException)?.code ?? "";
  const message = String((error as Error)?.message ?? error);
  if ((code === "EPERM" || code === "EACCES") && base === "documents" && process.platform === "darwin") {
    return new AkanNativeError(
      "PERMISSION_DENIED",
      `${message} (allow the app in System Settings > Privacy & Security > Files and Folders)`,
    );
  }
  return new AkanNativeError(CODES[code] ?? "INTERNAL", message);
}

function typeOf(st: Stats): EntryType {
  if (st.isSymbolicLink()) return "symlink";
  if (st.isFile()) return "file";
  if (st.isDirectory()) return "directory";
  return "other";
}

const infoOf = (st: Stats): FileInfo => ({
  type: typeOf(st),
  size: st.isFile() ? st.size : 0,
  mtime: Math.round(st.mtimeMs),
});

export class DesktopFiles {
  readonly #paths: ScopedPaths;
  readonly #queue = serialQueue();

  constructor(dirsFor: (ctx: DesktopContext) => Dirs) {
    this.#paths = createScopedPaths(dirsFor);
  }

  readFile(args: unknown, ctx: DesktopContext): Promise<{ data: string } | FileRef> {
    const o = checkObject(args);
    const path = this.#named(o, ctx, false);
    const encoding = checkEncoding(o.encoding, true);
    return this.#run(path.base, async () => {
      const target = await path.target();
      if (!target.exists) throw new AkanNativeError("NOT_FOUND", `${o.path} does not exist`);
      if (!(await stat(target.path)).isFile()) throw invalidArgs(`${o.path} is not a file`);
      // Without an encoding the file stays on disk and the native shell serves it (PL-7).
      if (encoding === undefined) return ctx.registerFile(target.path, mimeFor(basename(target.path)));
      const bytes = await readFile(target.path);
      return { data: encoding === "utf8" ? decodeUtf8(bytes) : bytesToBase64(bytes) };
    });
  }

  writeFile(args: unknown, ctx: DesktopContext): Promise<void> {
    const o = checkObject(args);
    const path = this.#named(o, ctx, false);
    const source = checkWriteSource(o);
    const append = checkFlag(o.append, "append");
    const recursive = checkFlag(o.recursive, "recursive");
    if (source.kind === "url")
      throw invalidArgs("url is resolved by the page on desktop; pass data (the JS API does this)");
    const bytes = source.encoding === "base64" ? base64ToBytes(source.data) : encodeUtf8(source.data);
    return this.#run(path.base, async () => {
      if (recursive) {
        const parent = await path.folder();
        if (!parent.exists) await mkdir(parent.path, { recursive: true });
      }
      await path.requireFolder(String(o.path));
      const target = await path.target();
      if (target.exists && !(await stat(target.path)).isFile()) throw invalidArgs(`${o.path} is not a file`);
      if (append) return appendFile(target.path, bytes);
      // Write-then-rename: a crash never leaves a half-written file (as preferences does).
      const tmp = join(dirname(target.path), `.${basename(target.path)}.${randomBytes(6).toString("hex")}.tmp`);
      try {
        await writeFile(tmp, bytes);
        await rename(tmp, target.path);
      } catch (error) {
        await rm(tmp, { force: true }).catch(() => {});
        throw error;
      }
    });
  }

  readDir(args: unknown, ctx: DesktopContext): Promise<{ entries: DirEntry[] }> {
    const o = checkObject(args);
    const path = this.#named(o, ctx, true);
    return this.#run(path.base, async () => {
      const dir = await path.target();
      if (!dir.exists) throw new AkanNativeError("NOT_FOUND", `${o.path || "."} does not exist`);
      if (!(await stat(dir.path)).isDirectory()) throw invalidArgs(`${o.path} is not a folder`);
      const entries: DirEntry[] = [];
      for (const name of await readdir(dir.path)) {
        // Entries outside the scope are not listed (a dot file under an allowed "notes/**", a denied folder).
        if (!path.shows(name)) continue;
        const st = await lstatOrNull(join(dir.path, name));
        if (st) entries.push({ name, ...infoOf(st) });
      }
      return { entries: sortEntries(entries) };
    });
  }

  stat(args: unknown, ctx: DesktopContext): Promise<FileInfo> {
    const o = checkObject(args);
    const path = this.#named(o, ctx, true);
    return this.#run(path.base, async () => {
      const target = await path.target();
      if (!target.exists) throw new AkanNativeError("NOT_FOUND", `${o.path} does not exist`);
      return infoOf(await stat(target.path));
    });
  }

  exists(args: unknown, ctx: DesktopContext): Promise<{ value: boolean }> {
    const path = this.#named(checkObject(args), ctx, true);
    return this.#run(path.base, async () => ({ value: (await path.target()).exists }));
  }

  mkdir(args: unknown, ctx: DesktopContext): Promise<void> {
    const o = checkObject(args);
    const path = this.#named(o, ctx, true);
    const recursive = checkFlag(o.recursive, "recursive");
    return this.#run(path.base, async () => {
      const target = await path.target();
      if (target.exists) {
        if (recursive && (await stat(target.path)).isDirectory()) return;
        throw invalidArgs(`${o.path || "the base folder"} already exists`);
      }
      if (!recursive) await path.requireFolder(String(o.path));
      await mkdir(target.path, { recursive });
    });
  }

  remove(args: unknown, ctx: DesktopContext): Promise<void> {
    const o = checkObject(args);
    const path = this.#named(o, ctx, false);
    const recursive = checkFlag(o.recursive, "recursive");
    return this.#run(path.base, async () => {
      const entry = await path.entry();
      const st = await lstatOrNull(entry.path);
      if (!st) throw new AkanNativeError("NOT_FOUND", `${o.path} does not exist`);
      if (!st.isDirectory()) return rm(entry.path);
      if (recursive) {
        await path.checkTree(entry.path);
        return rm(entry.path, { recursive: true });
      }
      try {
        await rmdir(entry.path);
      } catch (error) {
        if (errno(error) === "ENOTEMPTY" || errno(error) === "EEXIST")
          throw invalidArgs(`${o.path} is not empty (pass recursive: true)`);
        throw error;
      }
    });
  }

  async move(args: unknown, ctx: DesktopContext, keepSource: boolean): Promise<void> {
    const o = checkObject(args);
    const base = checkBase(o.base);
    const toBase = o.toBase === undefined || o.toBase === null ? base : checkBase(o.toBase, "toBase");
    const fromSegments = checkPath(o.from, false, "from");
    const toSegments = checkPath(o.to, false, "to");
    const from = this.#paths.at(ctx, base, fromSegments);
    const to = this.#paths.at(ctx, toBase, toSegments);
    return this.#run(base, async () => {
      // rename moves a link itself, copy copies what it points to
      const src = await (keepSource ? from.target() : from.entry());
      if (!src.exists) throw new AkanNativeError("NOT_FOUND", `${o.from} does not exist`);
      const srcStat = keepSource ? await stat(src.path) : await lstat(src.path);
      await to.requireFolder(String(o.to));
      const dst = await to.entry();
      if (dst.path === src.path) throw invalidArgs("from and to are the same path");
      if (dst.path.startsWith(src.path + sep)) throw invalidArgs("cannot move or copy a folder into itself");
      if (srcStat.isDirectory()) await from.checkTree(src.path, to);
      const dstStat = await lstatOrNull(dst.path);
      if (dstStat) {
        const same = dstStat.ino === srcStat.ino && dstStat.dev === srcStat.dev;
        if (same && keepSource) throw invalidArgs("from and to are the same file");
        if (!same) {
          if (dstStat.isDirectory()) throw invalidArgs(`${o.to} already exists and is a folder`);
          if (srcStat.isDirectory()) throw invalidArgs(`${o.to} already exists and is a file`);
        }
        // same && !keepSource: a case-only rename on a case-insensitive volume; rename handles it
      }
      if (keepSource) {
        await cp(src.path, dst.path, { recursive: true, force: true, errorOnExist: false, verbatimSymlinks: true });
        return;
      }
      try {
        await rename(src.path, dst.path);
      } catch (error) {
        if (errno(error) !== "EXDEV") throw error;
        // Different volumes (e.g. temp on another disk): copy, then remove the source.
        await cp(src.path, dst.path, { recursive: true, force: true, errorOnExist: false, verbatimSymlinks: true });
        await rm(src.path, { recursive: true, force: true });
      }
    });
  }

  paths(ctx: DesktopContext): Dirs {
    const dirs = this.#paths.dirs(ctx);
    return Object.fromEntries(BASES.map((base) => [base, dirs[base]])) as Dirs;
  }

  #named(args: Record<string, unknown>, ctx: DesktopContext, allowRoot: boolean): ScopedPath {
    const base = checkBase(args.base);
    return this.#paths.at(ctx, base, checkPath(args.path, allowRoot));
  }

  #run<T>(base: BaseDirectory, task: () => Promise<T>): Promise<T> {
    return this.#queue(task).catch((error: unknown) => {
      throw mapError(error, base);
    });
  }
}
