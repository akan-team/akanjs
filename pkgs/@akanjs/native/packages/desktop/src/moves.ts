// Moving app folders on macOS and Linux: an update put in place, and one put back (plugins/updates). A process killed
// halfway must leave an app at its path, since nothing else could finish the moves: where the file system can, the two
// folders are exchanged in one step. HFS+, NFS and glibc before 2.28 cannot, and get two renames.
import { dlopen, FFIType } from "bun:ffi";
import { renameSync } from "node:fs";
import { cstr } from "./ffi.ts";

const AT_FDCWD = -100;
const RENAME_EXCHANGE = 2;
const RENAME_SWAP = 2;

type Exchange = (one: Uint8Array, other: Uint8Array) => boolean;

const openExchange = (): Exchange => {
  if (process.platform === "darwin") {
    const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
      renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    });
    return (one, other) => symbols.renamex_np(one, other, RENAME_SWAP) === 0;
  }
  const { symbols } = dlopen("libc.so.6", {
    renameat2: { args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  });
  return (one, other) => symbols.renameat2(AT_FDCWD, one, AT_FDCWD, other, RENAME_EXCHANGE) === 0;
};

let opened: Exchange | undefined;

/** Exchanges two folders in one step; false when the system refused, with both where they were. */
export function exchangeFolders(one: string, other: string): boolean {
  if (process.platform === "win32") return false;
  try {
    opened ??= openExchange();
    return opened(cstr(one), cstr(other));
  } catch {
    return false;
  }
}

/**
 * Renames `moves` in order, or throws with every folder back where it was. [app, old], [next, app] replaces `app`
 * through an exchange with `next`; a kill before the rename that follows it leaves the replaced app at `next`, which
 * the updates plugin moves on at the next start.
 */
export function moveFolders(moves: [string, string][], exchange = exchangeFolders): void {
  const [replaced, replacement] = moves;
  if (moves.length === 2 && replaced && replacement?.[1] === replaced[0] && exchange(replaced[0], replacement[0])) {
    try {
      renameSync(replacement[0], replaced[1]);
    } catch (error) {
      if (exchange(replaced[0], replacement[0])) throw error;
      //? Neither back nor on: another start of the app moved the replaced one already, or the next one does.
      console.warn(`[akan-native] ${replacement[0]} stays until the next start`, error);
    }
    return;
  }
  const done: [string, string][] = [];
  try {
    for (const [from, to] of moves) {
      renameSync(from, to);
      done.unshift([from, to]);
    }
  } catch (error) {
    for (const [from, to] of done) {
      try {
        renameSync(to, from);
      } catch (undo) {
        console.error(`[akan-native] cannot put ${from} back`, undo);
      }
    }
    throw error;
  }
}
