// The files the shell serves at /__akan_native/file/<id> (FileRefs), and what releasing one deletes.

import { randomBytes } from "node:crypto";
import { existsSync, realpathSync, rmSync, statSync } from "node:fs";
import { extname, sep } from "node:path";
import { ID_FILE_REF } from "../../core/src/contract.ts";
import { AkanNativeError } from "../../core/src/index.ts";
import type { HostServices } from "./dispatcher.ts";
import type { reservedDirs } from "./paths.ts";

/** The shell's side: it knows a file by its id. */
export interface FileRoute {
  register(id: string, path: string, mime: string): void;
  /** False when the id is not served. */
  unregister(id: string): boolean;
}

const idOf = (url: string) => /^(?:app:\/\/localhost)?\/__akan_native\/file\/([^/?#]+)$/.exec(url)?.[1];
const inside = (dir: string, path: string) => path === dir || path.startsWith(dir + sep);
const resolved = (path: string) => (existsSync(path) ? realpathSync(path) : path);

/** `served`: the ids of this session, each with the path to delete at its release, or null for a file that stays. */
export const fileServing = (
  route: FileRoute,
  reserved: ReturnType<typeof reservedDirs>,
  served: Map<string, string | null>,
): Required<Pick<HostServices, "registerFile" | "servesFile" | "releaseFile">> => ({
  registerFile(path, mime, { temporary = false } = {}) {
    // L4: only regular files, and never the app's own storage (paths.ts reservedDirs).
    const real = realpathSync(path);
    const stat = statSync(real);
    if (!stat.isFile()) throw new AkanNativeError("INVALID_ARGS", `${path} is not a file`);
    for (const { root, except } of reserved) {
      if (inside(resolved(root), real) && !except.some((dir) => inside(resolved(dir), real))) {
        throw new AkanNativeError("NOT_ALLOWED", `${path} is in the app's own storage and cannot be served`);
      }
    }
    // ASCII letters and digits only: the route accepts no other id (kernel isFileRefId).
    const ext = [...extname(path).slice(1)]
      .filter((c) => ID_FILE_REF.extChars.includes(c))
      .join("")
      .slice(0, ID_FILE_REF.extMax);
    const id = randomBytes(12).toString("base64url") + (ext ? `.${ext}` : "");
    // The checked location, not the given path: a link along the path could change afterwards.
    route.register(id, real, mime);
    served.set(id, temporary ? real : null);
    return { url: `/__akan_native/file/${id}`, mime, size: stat.size };
  },
  servesFile: (url) => served.has(idOf(url) ?? ""),
  releaseFile(url) {
    const id = idOf(url);
    if (id === undefined || !route.unregister(id)) return false;
    const copy = served.get(id);
    served.delete(id);
    if (copy) {
      try {
        rmSync(copy, { force: true });
      } catch (error) {
        console.warn("[akan-native] a released file could not be deleted", error);
      }
    }
    return true;
  },
});
