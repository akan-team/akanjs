import { existsSync } from "node:fs";
import path from "node:path";

/**
 * A file of `akanjs` that a build puts in the app: the one `specifier` resolves to, or `beside` it. The workspace's own
 * install answers first, since a global CLI brings an `akanjs` of its own release with it.
 */
export const akanjsFileOf = (workspaceRoot: string, specifier: string, beside?: string) => {
  for (const from of [workspaceRoot, import.meta.dir]) {
    try {
      const entry = Bun.resolveSync(specifier, from);
      const file = beside ? path.join(path.dirname(entry), beside) : entry;
      if (existsSync(file)) return file;
    } catch {
      // No akanjs here, or a release without this export: the next install answers.
    }
  }
  return null;
};
