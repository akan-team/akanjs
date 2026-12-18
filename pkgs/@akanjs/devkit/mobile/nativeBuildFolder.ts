import { open, readdir } from "node:fs/promises";
import path from "node:path";
import { FileSys } from "../util/fileSys";

//* A Windows build empties its folder after minutes of web build, and Windows refuses that while its app still runs.
export class NativeBuildFolder {
  //? Opening for writing is the probe: Windows refuses it for a running .exe or .dll (EBUSY), but lets a rename through.
  static async heldFile(dir: string): Promise<string | null> {
    if (!(await FileSys.dirExists(dir))) return null;
    //? The .exe first: a running app holds its .dll too, and a person knows which program to quit by its .exe.
    for (const pattern of ["**/*.exe", "**/*.dll"])
      for await (const name of new Bun.Glob(pattern).scan({ cwd: dir, onlyFiles: true })) {
        const file = path.join(dir, name);
        const code = await open(file, "r+").then(
          async (handle) => await handle.close(),
          (error: NodeJS.ErrnoException) => error.code,
        );
        if (code === "EBUSY") return file;
      }
    return null;
  }

  static async programOf(held: string): Promise<string> {
    if (held.toLowerCase().endsWith(".exe")) return held;
    const names = await readdir(path.dirname(held)).catch(() => []);
    const exe = names.find((name) => name.toLowerCase().endsWith(".exe"));
    return exe ? path.join(path.dirname(held), exe) : held;
  }

  static async assertFree(dir: string) {
    const held = await NativeBuildFolder.heldFile(dir);
    if (!held) return;
    throw new Error(
      `${held} is in use, most likely by the app built there last, and the build empties ${dir} first. Quit ${await NativeBuildFolder.programOf(held)} and build again.`,
    );
  }
}
