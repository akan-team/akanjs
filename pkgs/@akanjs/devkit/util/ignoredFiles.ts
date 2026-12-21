import { readdir } from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import { FileSys } from "./fileSys";

interface ScopedIgnore {
  base: string;
  filter: ReturnType<typeof ignore>;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const ignoreIn = async (root: string, base: string): Promise<ScopedIgnore | null> => {
  const gitIgnorePath = path.join(root, base, ".gitignore");
  if (!(await FileSys.fileExists(gitIgnorePath))) return null;
  const filter = ignore({ ignorecase: process.platform !== "linux" }).add(
    (await FileSys.readText(gitIgnorePath)).split(/\r?\n/),
  );
  return { base, filter };
};

// Innermost `.gitignore` wins so a nested `!pattern` can override a parent file rule; ignored directories are never
// entered by `walk`, matching git.
const isIgnored = (relativePath: string, isDirectory: boolean, scopes: ScopedIgnore[]) => {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const scope = scopes[i];
    if (!scope) continue;
    const scoped = scope.base ? relativePath.slice(scope.base.length + 1) : relativePath;
    const fileTest = scope.filter.test(scoped);
    if (fileTest.ignored || fileTest.unignored) return fileTest.ignored;
    if (isDirectory) {
      const dirTest = scope.filter.test(`${scoped}/`);
      if (dirTest.ignored || dirTest.unignored) return dirTest.ignored;
    }
  }
  return false;
};

const walk = async (root: string, absoluteDir: string, scopes: ScopedIgnore[], files: string[]) => {
  const dir = path.relative(root, absoluteDir).split(path.sep).join("/");
  const own = await ignoreIn(root, dir);
  const inScope = own ? [...scopes, own] : scopes;
  for (const entry of await readdir(absoluteDir, { withFileTypes: true })) {
    const relativePath = `${dir}/${entry.name}`;
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    if (isIgnored(relativePath, entry.isDirectory(), inScope)) continue;
    if (entry.isDirectory()) await walk(root, path.join(absoluteDir, entry.name), inScope, files);
    else files.push(relativePath);
  }
};

/** Lists files under `dir` honoring `.gitignore` files above and within it, sorted by UTF-16 code unit. */
export async function listIgnoredFiles(root: string, dir: string): Promise<string[]> {
  const absoluteDir = path.join(root, dir);
  if (!(await FileSys.dirExists(absoluteDir))) return [];
  const parts = dir.split("/").filter(Boolean);
  const scopes: ScopedIgnore[] = [];
  for (let depth = 0; depth < parts.length; depth++) {
    const scope = await ignoreIn(root, parts.slice(0, depth).join("/"));
    if (scope) scopes.push(scope);
  }
  const files: string[] = [];
  await walk(root, absoluteDir, scopes, files);
  return files.sort(byCodeUnit);
}
