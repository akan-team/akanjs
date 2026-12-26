import path from "node:path";

/** Where a build puts the page of an app's `background.ts`. Apart from its builder, which brings TypeScript. */
export class BackgroundPage {
  static readonly dirName = "background";
  static readonly page = "background.html";
  static readonly handlers = "background.json";

  static outputDirOf(outDir: string) {
    return path.join(outDir, BackgroundPage.dirName);
  }
}
