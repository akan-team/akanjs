import { readdir } from "node:fs/promises";
import path from "node:path";
import type { Executor } from "../executors/executor";

//* A server started inside the build folder (`cd dist/apps/<app> && bun main.js`) writes its data beside main.js: the
//* database, the uploads and the app's own files. No build writes these names, so the next one can tell them apart.
export class BuildData {
  static readonly names: readonly string[] = ["sqlite", "local", "data"];

  static async clearAround(dist: Pick<Executor, "cwdPath" | "removeDir">): Promise<string[]> {
    const entries = await readdir(dist.cwdPath).catch(() => [] as string[]);
    const left = BuildData.names.filter((name) => entries.includes(name));
    if (!left.length) {
      await dist.removeDir(dist.cwdPath);
      return left;
    }
    //? Absolute: `getPath` folds a name the folder's own path ends in, so `csr` in dist/apps/csr is the whole folder.
    await Promise.all(
      entries.filter((name) => !left.includes(name)).map((name) => dist.removeDir(path.join(dist.cwdPath, name))),
    );
    return left;
  }

  static notice(appName: string, left: string[]) {
    return `dist/apps/${appName} keeps ${left.join(", ")}, the data of a server started there. Leave it out when you copy the build elsewhere, or delete it to start empty.`;
  }
}
