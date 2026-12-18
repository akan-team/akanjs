import { open } from "node:fs/promises";
import path from "node:path";
import { FileSys } from "../util/fileSys";

//* A Windows build empties its folder after minutes of web build, and Windows refuses that while its app still runs.
export class NativeBuildFolder {
  //? Opening for writing is the probe: Windows refuses it for a running .exe or .dll (EBUSY), but lets a rename through.
  static async heldFile(dir: string): Promise<string | null> {
    if (!(await FileSys.dirExists(dir))) return null;
    for await (const name of new Bun.Glob("**/*.{exe,dll}").scan({ cwd: dir, onlyFiles: true })) {
      const file = path.join(dir, name);
      const code = await open(file, "r+").then(
        async (handle) => await handle.close(),
        (error: NodeJS.ErrnoException) => error.code,
      );
      if (code === "EBUSY") return file;
    }
    return null;
  }

  static async assertFree(dir: string) {
    const held = await NativeBuildFolder.heldFile(dir);
    if (held)
      throw new Error(
        `${held} is in use, most likely by the app built there last, and the build empties ${dir} first. Quit it and build again.`,
      );
  }
}
