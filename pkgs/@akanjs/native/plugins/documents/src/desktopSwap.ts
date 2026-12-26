// The new content of a file, written beside it and put in its place in one step, so that a kill or a full disk leaves
// the old one whole.

import { dlopen, FFIType } from "bun:ffi";
import { randomBytes } from "node:crypto";
import { access, chmod, constants, lstat, open, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

const REPLACE_IGNORE_MERGE_ERRORS = 0x2;

const openKernel = () =>
  dlopen("kernel32.dll", {
    ReplaceFileW: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
  }).symbols;

let kernel: ReturnType<typeof openKernel> | undefined;

const wide = (path: string) => Buffer.from(`${path}\0`, "utf16le");

const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

const drop = (path: string) => unlink(path).catch(() => undefined);

/** ReplaceFileW keeps the file's permissions, creation time and streams, which a rename over it loses. */
async function replaceOnWindows(beside: string, path: string) {
  const old = `${beside}.old`;
  kernel ??= openKernel();
  if (kernel.ReplaceFileW(wide(path), wide(beside), wide(old), REPLACE_IGNORE_MERGE_ERRORS, null, null)) {
    await drop(old);
    return;
  }
  //? It can fail between its two moves, with the file under the name of the old one.
  if (!(await isThere(path)) && (await isThere(old))) await rename(old, path);
  throw Object.assign(new Error(`Windows did not replace ${path}`), { code: "EPERM" });
}

const replace = (beside: string, path: string) =>
  process.platform === "win32" ? replaceOnWindows(beside, path) : rename(beside, path);

/** Tags, access lists and the day it was made: a clone of the file on macOS, a file with the same attributes on Linux. */
async function copyAttributes(path: string, beside: string, mode: number) {
  const command = {
    darwin: ["/bin/cp", "-cp", path, beside],
    linux: ["cp", "--attributes-only", "--preserve=all", path, beside],
  }[process.platform as string];
  if (command) {
    const copied = await Bun.spawn(command, { stdio: ["ignore", "ignore", "ignore"] }).exited.catch(() => 1);
    if (copied === 0) return;
  }
  await (await open(beside, "w", mode)).close();
  await chmod(beside, mode);
}

export const versionOf = ({ size, changedAt }: { size: number; changedAt: number }) => `${size}-${changedAt}`;

export async function writeWhole(path: string, content: Uint8Array): Promise<string> {
  //? Never "w": it would make a file that somebody just deleted.
  const file = await open(path, "r+");
  try {
    await file.truncate(0);
    await file.writeFile(content);
    await file.sync();
    const { size, mtimeMs } = await file.stat();
    return versionOf({ size, changedAt: mtimeMs });
  } finally {
    await file.close();
  }
}

/** False where only writing into the file itself keeps what it is: another person's, or one with a second name. */
export async function canSwap(path: string): Promise<boolean> {
  const { nlink, uid } = await lstat(path);
  if (nlink > 1 || (process.getuid && uid !== process.getuid())) return false;
  return access(dirname(path), constants.W_OK).then(
    () => true,
    () => false,
  );
}

/** Null when `isSame` says that the file is another one by now. */
export async function swap(path: string, content: Uint8Array, isSame: () => Promise<boolean>): Promise<string | null> {
  const beside = join(dirname(path), `.akan-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await copyAttributes(path, beside, (await lstat(path)).mode & 0o777);
    const version = await writeWhole(beside, content);
    if (!(await isSame())) return null;
    await replace(beside, path);
    await syncFolder(dirname(path));
    return version;
  } finally {
    await drop(beside);
  }
}

/** A new name is on the disk only once its folder is. Not every file system can say so, and the file is whole anyway. */
async function syncFolder(folder: string) {
  if (process.platform === "win32") return;
  await open(folder, "r")
    .then((opened) => opened.sync().finally(() => opened.close()))
    .catch(() => undefined);
}
