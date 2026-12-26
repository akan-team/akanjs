# `akanjs/common/moduleConvention.ts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export type ModuleKind = (typeof moduleKinds)[number];

/** @internal */
export interface ModulePath {
    owner: string;
    kind: ModuleKind;
    name: string;
    folder: string;
    dir: string;
    file: null | string;
}

/** @internal */
export type ModuleRole = (typeof moduleRoles)[number];

/** @internal */
export type ModuleUiRole = (typeof moduleUiRoles)[number];

/** @internal */
export declare const generatedFileGlobs: string[];

/** @internal */
export declare const generatedLibFacetFiles: readonly [
    "cnst.ts",
    "db.ts",
    "dict.ts",
    "sig.ts",
    "srv.ts",
    "st.ts",
    "usePage.ts",
    "useClient.ts",
    "useServer.ts"
];

/** @internal */
export declare const generatedModuleUiIndexPattern: RegExp;

/** @internal */
export declare const internalLibDirs: readonly [
    "__lib",
    "__scalar",
    "__client",
    "__locale"
];

/** @internal */
export declare const isGeneratedFile: (relativePath: string) => boolean;

/** @internal */
export declare const isInternalLibDir: (dirname: string) => boolean;

/** @internal */
export declare const localeLibDir = "__locale";

/** @internal */
export declare const localeOfFile: (file: string) => null | string;

/** @internal */
export declare const moduleAbstractFileOf: (name: string) => string;

/** @internal */
export declare const moduleFolderOf: (kind: ModuleKind, name: string) => string;

/** @internal */
export declare const moduleKindOfLibDir: (dirname: string) => Exclude<ModuleKind, "scalar"> | null;

export declare const moduleKinds: readonly [
    "database",
    "service",
    "scalar"
];

/** @internal */
export declare const modulePathOf: (relativePath: string) => ModulePath | null;

/** @internal */
export declare const moduleRequiredRoleOf: {
    readonly database: "constant";
    readonly service: "service";
    readonly scalar: "constant";
};

/** @internal */
export declare const moduleRoleFileOf: (name: string, role: ModuleRole) => string;

/** @internal */
export declare const moduleRoleOf: (fileName: string) => ModuleRole | null;

/** @internal */
export declare const moduleRoles: readonly [
    "constant",
    "dictionary",
    "document",
    "service",
    "signal",
    "store"
];

/** @internal */
export declare const moduleRolesOf: {
    readonly database: readonly [
        "constant",
        "dictionary",
        "document",
        "service",
        "signal",
        "store"
    ];
    readonly service: readonly [
        "dictionary",
        "service",
        "signal",
        "store"
    ];
    readonly scalar: readonly [
        "constant",
        "dictionary",
        "document"
    ];
};

/** @internal */
export declare const moduleUiFileOf: (name: string, role: ModuleUiRole) => string;

/** @internal */
export declare const moduleUiIndexOf: (kind: ModuleKind, name: string, fileNames: readonly string[]) => null | string;

/** @internal */
export declare const moduleUiRoleOf: (fileName: string) => ModuleUiRole | null;

/** @internal */
export declare const moduleUiRoles: readonly [
    "Template",
    "Unit",
    "Util",
    "View",
    "Zone"
];

/** @internal */
export declare const moduleUiRolesOf: {
    readonly database: readonly [
        "Template",
        "Unit",
        "Util",
        "View",
        "Zone"
    ];
    readonly service: readonly [
        "Util",
        "Zone"
    ];
    readonly scalar: readonly [
        "Template",
        "Unit"
    ];
};

/** @internal */
export declare const ownerOf: (relativePath: string) => null | string;

/** @internal */
export declare const scalarLibDir = "__scalar";
```
