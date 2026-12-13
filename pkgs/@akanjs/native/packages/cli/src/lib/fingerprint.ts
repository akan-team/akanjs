import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export function sha(parts: (string | Uint8Array)[]): string {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
}

export function treeParts(dir: string, prefix = "", skip: readonly string[] = []): (string | Uint8Array)[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const rel = `${prefix}${name}`;
      if (skip.includes(rel)) return [];
      const path = join(dir, name);
      return statSync(path).isDirectory() ? treeParts(path, `${rel}/`, skip) : [rel, readFileSync(path)];
    });
}
