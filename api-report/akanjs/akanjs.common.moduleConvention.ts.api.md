# `akanjs/common/moduleConvention.ts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export type ModuleKind = (typeof moduleKinds)[number];

export interface ModulePath {
    owner: string;
    kind: ModuleKind;
    name: string;
    folder: string;
    dir: string;
    file: null | string;
}

export type ModuleRole = (typeof moduleRoles)[number];

export type ModuleUiRole = (typeof moduleUiRoles)[number];

export declare const generatedFileGlobs: string[];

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

export declare const generatedModuleUiIndexPattern: RegExp;

export declare const internalLibDirs: readonly [
    "__lib",
    "__scalar",
    "__client",
    "__locale"
];

export declare const isGeneratedFile: (relativePath: string) => boolean;

export declare const isInternalLibDir: (dirname: string) => boolean;

export declare const localeLibDir = "__locale";

/** @internal */
export declare const localeOfFile: (file: string) => null | string;

export declare const moduleAbstractFileOf: (name: string) => string;

export declare const moduleFolderOf: (kind: ModuleKind, name: string) => string;

export declare const moduleKindOfLibDir: (dirname: string) => Exclude<ModuleKind, "scalar"> | null;

export declare const moduleKinds: readonly [
    "database",
    "service",
    "scalar"
];

export declare const modulePathOf: (relativePath: string) => ModulePath | null;

export declare const moduleRequiredRoleOf: {
    readonly database: "constant";
    readonly service: "service";
    readonly scalar: "constant";
};

export declare const moduleRoleFileOf: (name: string, role: ModuleRole) => string;

export declare const moduleRoleOf: (fileName: string) => ModuleRole | null;

export declare const moduleRoles: readonly [
    "constant",
    "dictionary",
    "document",
    "service",
    "signal",
    "store"
];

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

export declare const moduleUiFileOf: (name: string, role: ModuleUiRole) => string;

export declare const moduleUiIndexOf: (kind: ModuleKind, name: string, fileNames: readonly string[]) => null | string;

export declare const moduleUiRoleOf: (fileName: string) => ModuleUiRole | null;

export declare const moduleUiRoles: readonly [
    "Template",
    "Unit",
    "Util",
    "View",
    "Zone"
];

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

export declare const ownerOf: (relativePath: string) => null | string;

export declare const scalarLibDir = "__scalar";
```
