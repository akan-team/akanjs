import { capitalize } from "./capitalize";
import { barrelFacetDirs } from "./facetBarrel";

export const moduleKinds = ["database", "service", "scalar"] as const;
/** @internal */
export type ModuleKind = (typeof moduleKinds)[number];

/** @internal */
export const moduleRoles = ["constant", "dictionary", "document", "service", "signal", "store"] as const;
/** @internal */
export type ModuleRole = (typeof moduleRoles)[number];

/** @internal */
export const moduleUiRoles = ["Template", "Unit", "Util", "View", "Zone"] as const;
/** @internal */
export type ModuleUiRole = (typeof moduleUiRoles)[number];

/** @internal */
export const moduleRolesOf = {
  database: moduleRoles,
  service: ["dictionary", "service", "signal", "store"],
  scalar: ["constant", "dictionary", "document"],
} as const satisfies Record<ModuleKind, readonly ModuleRole[]>;

/** @internal */
export const moduleUiRolesOf = {
  database: moduleUiRoles,
  service: ["Util", "Zone"],
  scalar: ["Template", "Unit"],
} as const satisfies Record<ModuleKind, readonly ModuleUiRole[]>;

/** @internal */
export const moduleRequiredRoleOf = {
  database: "constant",
  service: "service",
  scalar: "constant",
} as const satisfies Record<ModuleKind, ModuleRole>;

/** @internal */
export const scalarLibDir = "__scalar";
/** @internal */
export const localeLibDir = "__locale";
/** @internal */
export const internalLibDirs = ["__lib", scalarLibDir, "__client", localeLibDir] as const;

/** @internal */
export const isInternalLibDir = (dirname: string) => internalLibDirs.some((dir) => dir === dirname);

/** @internal */
/** The language whose texts a file under `lib/__locale/` holds, or `null` for any other file. */
export const localeOfFile = (file: string) =>
  /(?:^|[/\\])lib[/\\]__locale[/\\]([^/\\]+)\.json$/.exec(file)?.[1] ?? null;

/** @internal */
export const moduleKindOfLibDir = (dirname: string): Exclude<ModuleKind, "scalar"> | null =>
  dirname.startsWith("__") ? null : dirname.startsWith("_") ? "service" : "database";

/** @internal */
export const moduleFolderOf = (kind: ModuleKind, name: string) =>
  kind === "service" ? `_${name}` : kind === "scalar" ? `${scalarLibDir}/${name}` : name;

/** @internal */
export const moduleRoleFileOf = (name: string, role: ModuleRole) => `${name}.${role}.ts`;
/** @internal */
export const moduleUiFileOf = (name: string, role: ModuleUiRole) => `${capitalize(name)}.${role}.tsx`;
/** @internal */
export const moduleAbstractFileOf = (name: string) => `${name}.abstract.md`;

/** @internal */
export const moduleRoleOf = (fileName: string): ModuleRole | null =>
  moduleRoles.find((role) => fileName.endsWith(`.${role}.ts`)) ?? null;
/** @internal */
export const moduleUiRoleOf = (fileName: string): ModuleUiRole | null =>
  moduleUiRoles.find((role) => fileName.endsWith(`.${role}.tsx`)) ?? null;

/** @internal */
export const moduleUiIndexOf = (kind: ModuleKind, name: string, fileNames: readonly string[]) => {
  const roles = moduleUiRolesOf[kind].filter((role) => fileNames.includes(moduleUiFileOf(name, role)));
  if (!roles.length) return null;
  const model = capitalize(name);
  const imports = roles.map((role) => `import * as ${role} from "./${model}.${role}";`).join("\n");
  return `${imports}\n\nexport const ${model} = { ${roles.join(", ")} };\n`;
};
/** @internal */
export const generatedModuleUiIndexPattern = /* @__PURE__ */ (() =>
  new RegExp(
    String.raw`^(?:import \* as (?:${moduleUiRoles.join("|")}) from "\.\/\w+\.(?:${moduleUiRoles.join("|")})";\r?\n)+\r?\nexport const \w+ = \{ [\w, ]+ \};\s*$`,
  ))();

/** @internal */
export const ownerOf = (relativePath: string) => {
  const [root, name] = relativePath.split("/");
  return (root === "apps" || root === "libs") && name ? `${root}/${name}` : null;
};

/** @internal */
export interface ModulePath {
  owner: string;
  kind: ModuleKind;
  name: string;
  folder: string;
  dir: string;
  file: string | null;
}

/** @internal */
export const modulePathOf = (relativePath: string): ModulePath | null => {
  const owner = ownerOf(relativePath);
  const [, , lib, first, ...rest] = relativePath.split("/");
  if (!owner || lib !== "lib" || !first) return null;
  const libKind = moduleKindOfLibDir(first);
  const kind = first === scalarLibDir ? "scalar" : libKind;
  const dirname = kind === "scalar" ? rest.shift() : first;
  if (!kind || !dirname || (!rest.length && dirname.includes("."))) return null;
  const name = kind === "service" ? dirname.slice(1) : dirname;
  if (!name) return null;
  const folder = moduleFolderOf(kind, name);
  return { owner, kind, name, folder, dir: `${owner}/lib/${folder}`, file: rest.length ? rest.join("/") : null };
};

/** @internal */
export const generatedLibFacetFiles = [
  "cnst.ts",
  "db.ts",
  "dict.ts",
  "sig.ts",
  "srv.ts",
  "st.ts",
  "usePage.ts",
  "useClient.ts",
  "useServer.ts",
] as const;

//? `*` at the head is one app or lib (`apps/<name>`, `libs/<name>`), as the agent guide prints the list.
/** @internal */
export const generatedFileGlobs = /* @__PURE__ */ (() => [
  "*/client.ts",
  "*/server.ts",
  "libs/*/index.ts",
  ...generatedLibFacetFiles.map((file) => `*/lib/${file}`),
  "*/lib/__client/*.ts",
  "*/lib/**/index.ts",
  ...barrelFacetDirs.map((facet) => `*/${facet}/index.ts`),
])();

const generatedSysFiles: ReadonlySet<string> = /* @__PURE__ */ new Set(["client.ts", "server.ts"]);
const generatedLibFacetFileSet: ReadonlySet<string> = /* @__PURE__ */ new Set(generatedLibFacetFiles);

/** @internal */
export const isGeneratedFile = (relativePath: string) => {
  const [root, , first, ...rest] = relativePath.split("/");
  if (!ownerOf(relativePath) || !first) return false;
  if (!rest.length) return generatedSysFiles.has(first) || (root === "libs" && first === "index.ts");
  const [second] = rest;
  if (first !== "lib")
    return rest.length === 1 && second === "index.ts" && barrelFacetDirs.some((dir) => dir === first);
  if (rest.length === 1) return generatedLibFacetFileSet.has(second);
  if (second === "__client") return rest.length === 2 && relativePath.endsWith(".ts");
  return rest.at(-1) === "index.ts";
};
