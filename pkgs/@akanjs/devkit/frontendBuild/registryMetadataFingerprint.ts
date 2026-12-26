import fs from "node:fs";
import path from "node:path";
import { localeLibDir } from "akanjs/common";
import { DocumentFilters } from "./documentFilters";

//* The sources `lib/useClient.ts` and `lib/usePage.ts` read through macros, which no registry graph lists as a
//* dependency. A registry records their stamp, so a builder that loads one built before a signal or dictionary save
//* rebuilds it, whichever process saw that save (a builder restarted for it never finishes the rebuild it started).
export class RegistryMetadataFingerprint {
  static readonly #sources = ["**/*.{signal,dictionary}.ts", `${localeLibDir}/*.json`].map(
    (glob) => new Bun.Glob(glob),
  );
  static readonly #libFiles = ["sig.ts", "dict.ts", "useClient.ts"];

  /** `roots` are app and lib directories; the metadata files under each one's `lib/` count, and its filters. */
  static async of(
    roots: string[],
    isMetadataFile: (file: string) => boolean,
    sources = RegistryMetadataFingerprint.#sources,
  ): Promise<string> {
    const stamps: string[] = [];
    for (const root of new Set(roots)) {
      const libDir = path.join(root, "lib");
      if (!fs.existsSync(libDir)) continue;
      const files = RegistryMetadataFingerprint.#libFiles.map((name) => path.join(libDir, name));
      for (const glob of sources)
        for await (const relative of glob.scan({ cwd: libDir, onlyFiles: true }))
          files.push(path.join(libDir, relative));
      for (const file of files) {
        if (!isMetadataFile(file)) continue;
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (stat) stamps.push(`${file}:${stat.mtimeMs}:${stat.size}`);
      }
    }
    for (const file of await DocumentFilters.filesOf(roots)) stamps.push(`${file}:${DocumentFilters.hashOf(file)}`);
    return Bun.hash(stamps.sort((a, b) => a.localeCompare(b)).join("\n")).toString(36);
  }
}
