import { existsSync } from "node:fs";
import path from "node:path";
import { isInternalLibDir } from "akanjs/common";
import { GitRevision } from "./gitRevision";
import { ModuleLayout } from "./moduleLayout";
import { barrelFacetDirs, isAllowedLibFacetRootFile } from "./workspaceLayout";

export interface IgnoredPath {
  path: string;
  pattern: string;
  source: string;
}

//? A check compares with these, so they are committed; `akan.*.json`, a line of older templates, also matches them.
const recordFiles = ["akan.baseline.json", "akan.budget.json"];

export class IgnoredLayerPaths {
  static async of(workspaceRoot: string, sysRoot: string): Promise<IgnoredPath[]> {
    const sysPath = path.relative(workspaceRoot, sysRoot).split(path.sep).join("/");
    const candidates = await Promise.all([
      ...barrelFacetDirs.map(async (facet) => await IgnoredLayerPaths.#sourcesIn(sysRoot, facet)),
      IgnoredLayerPaths.#modulesOf(sysRoot),
      IgnoredLayerPaths.#sourcesUnder(sysRoot, "page"),
      recordFiles.filter((filename) => existsSync(path.join(sysRoot, filename))),
    ]);
    const paths = candidates.flat().map((candidate) => `${sysPath}/${candidate}`);
    if (!paths.length) return [];
    const ignored = await IgnoredLayerPaths.among(workspaceRoot, paths);
    return ignored.filter(({ path: file }) => !ignored.some(({ path: dir }) => file !== dir && file.startsWith(dir)));
  }

  static hintOf({ path: ignored, pattern, source }: IgnoredPath) {
    const literal = ignored.replace(/[\\[\]*?]/g, "\\$&");
    const record = recordFiles.find((filename) => path.posix.basename(ignored) === filename);
    const remedy = record
      ? `add !${record} as a line of its own at the end of .gitignore, and commit both`
      : `rename it, or add !/${literal} as a line of its own at the end of .gitignore`;
    return `${ignored} is ignored by git (the pattern ${pattern} in ${source}), so it is never committed and is missing from every other checkout; ${remedy}`;
  }

  static async #sourcesIn(sysRoot: string, folder: string) {
    const { files, dirs } = await ModuleLayout.entriesOf(path.join(sysRoot, folder));
    return [
      ...files.filter((filename) => !/^index\.tsx?$/.test(filename)).map((filename) => `${folder}/${filename}`),
      ...dirs.map((dirname) => `${folder}/${dirname}/`),
    ];
  }

  static async #modulesOf(sysRoot: string) {
    const [folders, { files, dirs }] = await Promise.all([
      ModuleLayout.foldersOf(sysRoot),
      ModuleLayout.entriesOf(path.join(sysRoot, "lib")),
    ]);
    const inside = await Promise.all(
      folders.map(async ({ folder }) => [
        `lib/${folder}/`,
        ...(await IgnoredLayerPaths.#sourcesIn(sysRoot, `lib/${folder}`)),
      ]),
    );
    const others = [
      ...files.filter((file) => !isAllowedLibFacetRootFile(file) || file === "option.ts"),
      ...dirs.filter((dir) => dir.startsWith("__") && !isInternalLibDir(dir)).map((dir) => `${dir}/`),
    ];
    return [...inside.flat(), ...others.map((name) => `lib/${name}`)];
  }

  //? `(libs)` holds the links sync makes to the pages of the libraries.
  static async #sourcesUnder(sysRoot: string, folder: string): Promise<string[]> {
    const sources = (await IgnoredLayerPaths.#sourcesIn(sysRoot, folder)).filter(
      (source) => !source.endsWith("/(libs)/"),
    );
    const nested = await Promise.all(
      sources
        .filter((source) => source.endsWith("/"))
        .map(async (source) => await IgnoredLayerPaths.#sourcesUnder(sysRoot, source.slice(0, -1))),
    );
    return [...sources, ...nested.flat()];
  }

  //? `git check-ignore` exits 1 when nothing is ignored and 128 outside a git repository: neither is a failure here.
  //? With `-v` it also lists a file that a `!` line brought back.
  static async among(workspaceRoot: string, candidates: string[]): Promise<IgnoredPath[]> {
    try {
      const proc = Bun.spawn(GitRevision.argv(["check-ignore", "-v", "-z", "--stdin"]), {
        cwd: workspaceRoot,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
        stdin: new Blob([candidates.join("\0")]),
        stdout: "pipe",
        stderr: "ignore",
      });
      const [text, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (exitCode !== 0) return [];
      const fields = text.split("\0");
      return Array.from({ length: Math.floor(fields.length / 4) }, (_, idx) => {
        const [source = "", line = "", pattern = "", file = ""] = fields.slice(idx * 4, idx * 4 + 4);
        return { path: file, pattern, source: `${source}, line ${line}` };
      }).filter(({ pattern }) => !pattern.startsWith("!"));
    } catch {
      return [];
    }
  }
}
