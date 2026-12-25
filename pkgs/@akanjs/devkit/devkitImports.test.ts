import { describe, expect, test } from "bun:test";
import path from "node:path";

const devkitDir = import.meta.dir;
const cliDir = path.resolve(devkitDir, "../cli");

const reachesCli = (file: string, specifier: string) => {
  if (specifier === "@akanjs/cli" || specifier.startsWith("@akanjs/cli/")) return true;
  if (!specifier.startsWith("../")) return false;
  const target = path.resolve(path.dirname(file), specifier);
  return target === cliDir || target.startsWith(`${cliDir}${path.sep}`);
};

const cliReferences = async () => {
  const found: string[] = [];
  for await (const relative of new Bun.Glob("**/*.{ts,tsx,mts,js}").scan({ cwd: devkitDir })) {
    //? `local/` holds the temp workspaces other test files create and delete while this one reads.
    if (/^(node_modules|local)[\\/]/.test(relative) || relative === path.basename(import.meta.path)) continue;
    const file = path.join(devkitDir, relative);
    const source = await Bun.file(file).text();
    const imports = source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^import\s*)["']([^"']+)["']/gm);
    const relativePaths = source.matchAll(/["'`](\.\.\/[^"'`$]*)["'`]/g);
    for (const [, specifier] of [...imports, ...relativePaths])
      if (specifier && reachesCli(file, specifier)) found.push(`${relative}: ${specifier}`);
  }
  return [...new Set(found)].sort();
};

const templatesDir = path.join(devkitDir, "templates");

//? The CLI build copies templates/ alone and runs the template files from the copy.
const importsLeavingTemplates = async () => {
  const found: string[] = [];
  for await (const relative of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: templatesDir, dot: true })) {
    const file = path.join(templatesDir, relative);
    for (const [, specifier = ""] of (await Bun.file(file).text()).matchAll(/^import\s[^"'`]*["'](\.[^"']*)["'];?$/gm))
      if (!path.resolve(path.dirname(file), specifier).startsWith(`${templatesDir}${path.sep}`))
        found.push(`${relative}: ${specifier}`);
  }
  return found.sort();
};

describe("devkit and the CLI", () => {
  test("a template file imports nothing outside templates/", async () => {
    expect(await importsLeavingTemplates()).toEqual([]);
  });

  test("devkit never imports or reads a file of @akanjs/cli", async () => {
    expect(await cliReferences()).toEqual([]);
  });

  test("the check catches a package import and a relative path into the CLI", () => {
    const file = path.join(devkitDir, "guideline/prompter.ts");
    expect(reachesCli(file, "@akanjs/cli/verify/verifyReport")).toBe(true);
    expect(reachesCli(file, "../../cli/guidelines")).toBe(true);
    expect(reachesCli(file, "../../client")).toBe(false);
    expect(reachesCli(file, "../templates")).toBe(false);
  });
});
