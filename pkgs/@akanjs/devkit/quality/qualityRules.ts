import { moduleKinds, moduleRoles, moduleUiRolesOf } from "akanjs/common";
import { libFacetRootAllowedFiles, rootAllowedDirs, type SysType } from "../workspace/workspaceLayout";

export type QualityScope = "global" | "file" | "convention" | "layout" | "ssr" | "agent" | "save" | "query" | "comment";

export interface QualityRule {
  rule: string;
  scope: QualityScope;
  fix?: string;
}

const orListOf = (names: string[]) => `${names.slice(0, -1).join(", ")}, or ${names.at(-1)}`;
const rootFoldersOf = (type: SysType) => orListOf([...rootAllowedDirs[type]].filter((dir) => !dir.startsWith(".")));
const libFacetFiles = [...libFacetRootAllowedFiles].sort().join(", ");
const moduleUiNames = {
  database: "<Model>",
  service: "<Service>",
  scalar: "<Scalar>",
} as const;
const moduleUiFiles = moduleKinds
  .map((kind) => `${kind} modules use ${moduleUiNames[kind]}.${moduleUiRolesOf[kind].join("/")}.tsx`)
  .join(", ");

const rootFix = (type: SysType, kind: "file" | "folder") =>
  kind === "file"
    ? `Move the file into a conventional ${type} folder (${rootFoldersOf(type)}).`
    : `Move the folder's contents into a conventional ${type} folder (${rootFoldersOf(type)}) and delete it.`;

const conventionFix =
  "Keep only the model's allowed declarations in this file; move other logic to the matching domain file (service, document, store, etc.).";

//* Every rule `akan quality scan` can report; a rule without a fix here writes one per warning.
export class QualityRules {
  static readonly maxFileLines = 2000;

  static readonly table: readonly QualityRule[] = [
    {
      rule: "akan.global.duplicate-exported-function-name",
      scope: "global",
      fix: "Rename one of the exports, or if they are the same thing, extract it into one shared module and import it in both places.",
    },
    {
      rule: "akan.global.duplicate-exported-function-body",
      scope: "global",
      fix: "Extract the shared implementation into a single exported helper and import it, instead of copying the body.",
    },
    {
      rule: "akan.global.test-only-export",
      scope: "global",
      fix: "Delete the export together with its test. If a live caller in the same file needs it, keep it unexported and test it through that caller.",
    },
    {
      rule: "akan.global.unused-export",
      scope: "global",
      fix: "Delete the export, and its file once nothing in it is used.",
    },
    { rule: "akan.global.kind-branch", scope: "global" },
    {
      rule: "akan.file.max-lines",
      scope: "file",
      fix: "Break the file into smaller focused modules; keep one primary responsibility per file.",
    },
    {
      rule: "akan.file.placeholder-export",
      scope: "file",
      fix: "Remove the placeholder export; generated indexes should only re-export real modules.",
    },
    {
      rule: "akan.file.bang-comment-in-client",
      scope: "file",
      fix: "Rewrite the marker as `// FIXME:` or `// TODO:`. Keep the bang form for server, srvkit, and CLI files.",
    },
    {
      rule: "akan.file.dictionary-stale-text",
      scope: "file",
      fix: "Replace the scaffold text with real localized copy for this dictionary entry.",
    },
    {
      rule: "akan.file.global-declaration",
      scope: "file",
      fix: "Move the global declaration into an approved low-level integration file (e.g. webkit) and keep it isolated.",
    },
    {
      rule: "akan.file.window-augmentation",
      scope: "file",
      fix: "Move the Window augmentation into an approved browser integration file and keep it isolated.",
    },
    {
      rule: "akan.file.prototype-mutation",
      scope: "file",
      fix: "Avoid prototype mutation, or isolate it in an approved low-level integration file.",
    },
    {
      rule: "akan.file.class-export-global-declaration",
      scope: "file",
      fix: "Move the helper to a sibling file and import it into the class module.",
    },
    {
      rule: "akan.file.component-internal-declaration",
      scope: "file",
      fix: "Move the type or helper to a type/util file in ui/, webkit/, or common/ by purpose. If it is the component's props, declare it as `interface <Component>Props`.",
    },
    {
      rule: "akan.file.component-export",
      scope: "file",
      fix: "Move the value or type to a util/constant/type file in ui/, webkit/, or common/ and import it. Adding `export` is not a valid fix — only PascalCase components and their `<Component>Props` interface belong here.",
    },
    { rule: "akan.baseline.exceptions", scope: "file" },
    ...moduleRoles.map((role) => ({
      rule: `akan.convention.${role}`,
      scope: "convention" as const,
      fix: conventionFix,
    })),
    { rule: "akan.layout.app-root-file", scope: "layout", fix: rootFix("app", "file") },
    { rule: "akan.layout.app-root-folder", scope: "layout", fix: rootFix("app", "folder") },
    { rule: "akan.layout.lib-root-file", scope: "layout", fix: rootFix("lib", "file") },
    { rule: "akan.layout.lib-root-folder", scope: "layout", fix: rootFix("lib", "folder") },
    {
      rule: "akan.layout.facet-index-shadow",
      scope: "layout",
      fix: "Delete the hand-written index file and run akan sync; move a namespace it builds into <facet>/<Folder>/index.tsx.",
    },
    {
      rule: "akan.layout.lib-facet-file",
      scope: "layout",
      fix: `Move the file into a domain module folder under lib/ (a test beside the file it covers, or into srvkit/ when it drives several modules); the lib facet root holds only ${libFacetFiles}.`,
    },
    {
      rule: "akan.layout.lib-internal-folder",
      scope: "layout",
      fix: "Rename the folder: a `__` prefix under lib/ is the framework's, so a service module is lib/_<service> and a scalar is lib/__scalar/<scalar>.",
    },
    {
      rule: "akan.layout.lib-migration",
      scope: "layout",
      fix: "Move the migration into script/migration of the app whose database it changes.",
    },
    {
      rule: "akan.layout.module-folder",
      scope: "layout",
      fix: "Flatten the folder into the module, or move it to ui/, webkit/, srvkit/ or common/ by purpose.",
    },
    {
      rule: "akan.layout.module-file",
      scope: "layout",
      fix: "Rename the file to <module>.<role>.ts with a role its module kind allows, or move it to srvkit/ or common/ if it is not a module file.",
    },
    {
      rule: "akan.layout.module-ui-file",
      scope: "layout",
      fix: "Rename the file to an allowed module UI name, or move it to ui/ if it is not a module component.",
    },
    {
      rule: "akan.ssr.unnecessary-use-client",
      scope: "ssr",
      fix: 'Delete the "use client" directive so the file renders on the server. If it exists only to wrap one client child, drop the wrapper and use the child directly.',
    },
    {
      rule: "akan.ssr.client-static-component",
      scope: "ssr",
      fix: "Move the component to a server file — a <Model>.Unit.tsx / <Model>.View.tsx for a module, or a ui/ file with no directive — and reference it from the client file.",
    },
    {
      rule: "akan.ssr.client-static-markup",
      scope: "ssr",
      fix: "Keep the interactive element in the client component and hoist the static subtree into a server component, then accept it as `children` or render it through a Unit/View reference.",
    },
    {
      rule: "akan.ssr.client-mount-load",
      scope: "ssr",
      fix: "Load the data in the route with `fetch.initX(...)` / `fetch.viewX(...)` and pass the init/view object down as a prop; the client store hydrates from it and the effect goes away.",
    },
    { rule: "akan.ssr.render-mutation", scope: "ssr" },
    {
      rule: "akan.ssr.module-missing-server-view",
      scope: "ssr",
      fix: "Add a <Model>.Unit.tsx for list/card rendering and a <Model>.View.tsx for the detail surface, then have the Zone delegate to them.",
    },
    {
      rule: "akan.ssr.template-client-state",
      scope: "ssr",
      fix: "Bind the field to the store instead: `value={xForm.field}` with `onChange={st.do.setFieldOnX}`.",
    },
    {
      rule: "akan.agent.unpublished-form-setter",
      scope: "agent",
      fix: "Pass the setter by reference where the wrapper only forwards (onChange={st.do.setTitleOnTask}); move normalization into the control's own transform prop; move a multi-write into a _postSet<Field> hook on the store, keeping the generated setter on the control.",
    },
    { rule: "akan.save.lost-write", scope: "save" },
    { rule: "akan.query.list-equal", scope: "query" },
    {
      rule: "akan.comment.density",
      scope: "comment",
      fix: 'Delete comments that restate the code, label a section, or narrate a step; keep only those carrying a fact the code cannot show, such as a vendor quirk or security reasoning (AGENTS.md "Comments").',
    },
    {
      rule: "akan.comment.deprecated-marker",
      scope: "comment",
      fix: "Replace the comment with `/** @deprecated <what to use instead> */` on the declaration, so every use site shows it struck through.",
    },
  ];

  static readonly #fixes = new Map(QualityRules.table.map(({ rule, fix }) => [rule, fix]));

  static fixOf(rule: string) {
    return QualityRules.#fixes.get(rule);
  }

  static readonly suggested = [
    "Keep generated scanSync index files out of hand-written changes; generated indexes should only contain one-depth export statements.",
    "Generated Akan index files should not contain placeholder exports such as aa, dumb, dumb2, or some*Logic.",
    "Dictionary text should not contain scaffold wording, misspellings, or stale copied domain nouns.",
    "Global declarations, Window augmentation, and prototype mutation should stay in explicitly approved low-level integration files.",
    `Keep app root folders small and conventional: application code belongs under ${rootFoldersOf("app")}.`,
    `Keep apps/*/lib and libs/*/lib root files limited to the support facets ${libFacetFiles}.`,
    "Use domain module folders consistently: lib/<model> for database modules, lib/_<service> for service modules, and lib/__scalar/<scalar> for scalar modules.",
    `Keep module UI filenames predictable: ${moduleUiFiles}.`,
    "Hand a form control its store setter by reference so the field publishes an agent tool; put normalization in the control's transform prop and a multi-write in a _postSet<Field> hook on the store.",
    "Move shared app and lib utilities to common/ instead of creating apps/*/base or libs/*/base.",
    "Avoid large mixed-purpose class files; class export files should import helpers from neighboring utility files instead of declaring them inline.",
  ];
}
