import fs from "node:fs/promises";
import path from "node:path";
import { type AssetHeaderOptions, builtFileCacheControl } from "../assetHeaders";
import type { ContentEncoding } from "../contentEncoding";
import { staysInTree } from "../staticPath";

export type BuiltFileRoot = "client" | "styles" | "fonts" | "dict";

export interface BuiltFile {
  /** As in its URL, after `/_akan/`. */
  name: string;
  type: string;
  /** What its validators are made of, whichever form of it is held. */
  size: number;
  modified: number;
  encoding: Extract<ContentEncoding, "br"> | null;
  /** The form that is read: the brotli one where the build wrote it. */
  heldAt: string;
  heldBytes: number;
}

/** The files a build wrote for browsers, each in one of the folders the server answers from to anybody. */
export class BuiltFiles {
  static readonly #fallbackTypes: Record<BuiltFileRoot, string> = {
    client: "application/javascript",
    styles: "text/css; charset=utf-8",
    fonts: "font/woff2",
    dict: "text/javascript; charset=utf-8",
  };
  static readonly #roots = Object.keys(BuiltFiles.#fallbackTypes) as BuiltFileRoot[];
  static readonly #leftOut = /\.(?:br|gz|map)$/;

  static typeOf(root: BuiltFileRoot, file: string): string {
    if (root === "styles" && file.endsWith(".css")) return BuiltFiles.#fallbackTypes.styles;
    return Bun.file(file).type || BuiltFiles.#fallbackTypes[root];
  }

  static headersOf(root: BuiltFileRoot, type: string): Omit<AssetHeaderOptions, "cacheControl"> {
    return { contentType: type, anyOrigin: root === "fonts" || (root === "styles" && type.startsWith("font/")) };
  }

  /** Those whose name stands for what they hold, so a file of that name is the same in every build. */
  static async list(artifactDir: string): Promise<BuiltFile[]> {
    const files = await Promise.all(BuiltFiles.#roots.map((root) => BuiltFiles.#in(artifactDir, root)));
    return files.flat().sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  static versionOf(files: BuiltFile[]): string {
    const names = files.map(({ name }) => name).join("\n");
    return new Bun.CryptoHasher("sha256").update(names).digest("hex").slice(0, 16);
  }

  static async #in(artifactDir: string, root: BuiltFileRoot): Promise<BuiltFile[]> {
    const folder = path.join(artifactDir, root);
    if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) return [];
    const names = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: folder }));
    const files = names.flatMap((found) => {
      const name = `${root}/${found.replaceAll(path.sep, "/")}`;
      const file = path.join(folder, found);
      if (BuiltFiles.#leftOut.test(name) || !builtFileCacheControl(`/_akan/${name}`).includes("immutable")) return [];
      return staysInTree(folder, file) ? [{ name, file }] : [];
    });
    return await Promise.all(
      files.map(async ({ name, file }) => {
        const [whole, brotli] = await Promise.all([fs.stat(file), fs.stat(`${file}.br`).catch(() => null)]);
        return {
          name,
          type: BuiltFiles.typeOf(root, file),
          size: whole.size,
          modified: whole.mtimeMs,
          encoding: brotli ? ("br" as const) : null,
          heldAt: brotli ? `${file}.br` : file,
          heldBytes: (brotli ?? whole).size,
        };
      }),
    );
  }
}
