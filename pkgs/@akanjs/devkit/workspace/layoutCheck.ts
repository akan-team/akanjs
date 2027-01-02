import path from "node:path";
import {
  capitalize,
  isInternalLibDir,
  localeLibDir,
  localeOfFile,
  moduleAbstractFileOf,
  type ModuleRole,
  moduleRolesOf,
  type ModuleUiRole,
  moduleUiRolesOf,
  scalarLibDir,
} from "akanjs/common";
import { type ModuleFolder, ModuleLayout } from "./moduleLayout";
import {
  barrelFacetDirs,
  facetIndexShadowOf,
  isAllowedLibFacetRootFile,
  libFacetRootHintOf,
  moduleTestHint,
  moduleTestTargetOf,
  rootAllowedDirs,
  rootAllowedFiles,
  rootEntryHintOf,
  type SysType,
} from "./workspaceLayout";

export interface LayoutSys {
  type: SysType;
  name: string;
  root: string;
}

export type LayoutRule =
  | `akan.layout.${SysType}-root-${"file" | "folder"}`
  | "akan.layout.facet-index-shadow"
  | "akan.layout.lib-facet-file"
  | "akan.layout.lib-internal-folder"
  | "akan.layout.lib-migration"
  | "akan.layout.module-folder"
  | "akan.layout.module-file"
  | "akan.layout.module-ui-file";

export interface LayoutViolation {
  path: string;
  rule: LayoutRule;
  hint: string;
}

const uiFilePattern = /^([A-Z][A-Za-z0-9]+)\.([A-Z][A-Za-z0-9]*)\.tsx$/;
//? `toMatchSnapshot()` in a module's test has Bun write it beside the test, and it is committed with it.
const snapshotDir = "__snapshots__";
const roleFilePattern = /^([a-z][a-zA-Z0-9]*)\.([a-z][a-z0-9]*)\.ts$/;

export class LayoutCheck {
  static readonly migrationDir = "script/migration";

  static async run(sys: LayoutSys): Promise<LayoutViolation[]> {
    const sysPath = `${sys.type}s/${sys.name}`;
    const violations: LayoutViolation[] = [];
    const add = (relativePath: string, rule: LayoutRule, hint: string) =>
      violations.push({ path: path.posix.join(sysPath, relativePath), rule, hint });
    const [root, lib, scalars, locales, folders, ...facets] = await Promise.all([
      ModuleLayout.entriesOf(sys.root),
      ModuleLayout.entriesOf(path.join(sys.root, "lib")),
      ModuleLayout.entriesOf(path.join(sys.root, "lib", scalarLibDir)),
      ModuleLayout.entriesOf(path.join(sys.root, "lib", localeLibDir)),
      ModuleLayout.foldersOf(sys.root),
      ...barrelFacetDirs.map((facet) => ModuleLayout.entriesOf(path.join(sys.root, facet))),
    ]);

    for (const filename of root.files)
      if (!rootAllowedFiles[sys.type].has(filename))
        add(
          filename,
          `akan.layout.${sys.type}-root-file`,
          rootEntryHintOf(sys.type, filename) ?? `unsupported ${sys.type} root file`,
        );
    for (const dirname of root.dirs)
      if (!rootAllowedDirs[sys.type].has(dirname))
        add(
          dirname,
          `akan.layout.${sys.type}-root-folder`,
          rootEntryHintOf(sys.type, dirname) ?? `unsupported ${sys.type} root folder`,
        );
    barrelFacetDirs.forEach((facet, idx) => {
      for (const filename of facets[idx]?.files ?? []) {
        const shadow = facetIndexShadowOf(`${facet}/${filename}`);
        if (shadow) add(`${facet}/${filename}`, "akan.layout.facet-index-shadow", shadow);
      }
    });
    if (sys.type === "lib" && (await ModuleLayout.isDir(sys.root, LayoutCheck.migrationDir)))
      add(
        LayoutCheck.migrationDir,
        "akan.layout.lib-migration",
        "a lib's migrations are never run; a migration goes in the script/migration of the app whose database it changes",
      );

    for (const filename of lib.files)
      if (!isAllowedLibFacetRootFile(filename))
        add(
          `lib/${filename}`,
          "akan.layout.lib-facet-file",
          libFacetRootHintOf(filename) ?? "unsupported lib facet root file",
        );
    for (const dirname of lib.dirs)
      if (dirname.startsWith("__") && !isInternalLibDir(dirname))
        add(`lib/${dirname}`, "akan.layout.lib-internal-folder", "unsupported internal lib folder");
    for (const filename of scalars.files)
      add(`lib/${scalarLibDir}/${filename}`, "akan.layout.module-file", "unsupported module file");
    if (sys.type === "lib" && lib.dirs.includes(localeLibDir))
      add(
        `lib/${localeLibDir}`,
        "akan.layout.lib-internal-folder",
        "a lib's texts stay in its dictionaries; the app that adds a language or rewords a text holds the file",
      );
    else
      for (const name of [...locales.files, ...locales.dirs])
        if (localeOfFile(`lib/${localeLibDir}/${name}`) === null)
          add(
            `lib/${localeLibDir}/${name}`,
            "akan.layout.lib-internal-folder",
            "this folder holds one <lang>.json for each language",
          );
    for (const folder of folders) LayoutCheck.#checkModule(folder, add);

    return violations.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  static #checkModule(
    { kind, name, folder, files, dirs }: ModuleFolder,
    add: (relativePath: string, rule: LayoutRule, hint: string) => void,
  ) {
    const roles: readonly ModuleRole[] = moduleRolesOf[kind];
    const uiRoles: readonly ModuleUiRole[] = moduleUiRolesOf[kind];
    for (const dirname of dirs.filter((dirname) => dirname !== snapshotDir))
      add(`lib/${folder}/${dirname}`, "akan.layout.module-folder", "unsupported module folder");
    for (const filename of files) {
      if (filename === "index.ts" || filename === "index.tsx" || filename === moduleAbstractFileOf(name)) continue;
      const testTarget = moduleTestTargetOf(filename);
      const sourceName = testTarget ?? filename;
      const rule = sourceName.endsWith(".tsx") ? "akan.layout.module-ui-file" : "akan.layout.module-file";
      const report = (hint: string) => add(`lib/${folder}/${filename}`, rule, hint);
      const uiMatch = sourceName.match(uiFilePattern);
      const match = uiMatch ?? sourceName.match(roleFilePattern);
      if (!match) {
        report(testTarget ? moduleTestHint : "unsupported module file");
        continue;
      }
      const [, fileModuleName, role] = match;
      const expectedName = uiMatch ? capitalize(name) : name;
      if (fileModuleName !== expectedName)
        report(`module name mismatch: expected '${expectedName}', got '${fileModuleName}'`);
      if (!(uiMatch ? uiRoles : roles).some((allowed) => allowed === role))
        report(testTarget ? moduleTestHint : `unsupported ${kind}${uiMatch ? " UI" : ""} file`);
    }
  }
}
