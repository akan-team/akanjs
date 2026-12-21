import path from "node:path";

export class BuildMetafile {
  static dirOf(workspaceRoot: string, appCwdPath: string): string | null {
    const flag = process.env.AKAN_BUILD_METAFILE;
    if (!flag || flag === "0" || flag === "false") return null;
    return path.join(workspaceRoot, "local", "build-meta", path.basename(appCwdPath));
  }

  static async write(dir: string, name: string, metafile: object): Promise<void> {
    await Bun.write(path.join(dir, `${name}.json`), JSON.stringify(metafile));
  }
}
