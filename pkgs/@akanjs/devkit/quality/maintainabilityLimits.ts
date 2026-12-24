import path from "node:path";
import { parseSourceWithoutParents, ts } from "../util/typescript";
import { AbstractDoc } from "./abstractDoc";

export type FileKind =
  | keyof typeof MaintainabilityLimits.fileMaxLines
  | keyof typeof MaintainabilityLimits.folderMaxLines;

export class MaintainabilityLimits {
  static readonly fileMaxLines = {
    ".Template.tsx": 400,
    ".Unit.tsx": 400,
    ".Util.tsx": 400,
    ".View.tsx": 400,
    ".Zone.tsx": 400,
    ".store.ts": 400,
    ".document.ts": 2000,
    ".service.ts": 2000,
    [AbstractDoc.suffix]: AbstractDoc.maxLines,
  } as const;
  static readonly folderMaxLines = { "ui/": 400, "webkit/": 400 } as const;
  static readonly #maxLinesByKind = { ...MaintainabilityLimits.fileMaxLines, ...MaintainabilityLimits.folderMaxLines };
  static readonly componentMaxLines = 250;
  static readonly componentMaxStoreAccesses = 16;
  static readonly packageFileMaxLines = 800;
  static readonly functionMaxLines = 150;
  static readonly classMaxMembers = 60;
  //? The request-path facets: a failure there reaches a caller, who branches on its code rather than its message.
  static readonly bareErrorRoots: ReadonlyMap<string, readonly string[]> = new Map([
    [
      "akanjs",
      [
        "server/",
        "service/",
        "signal/",
        "constant/",
        "document/",
        "fetch/",
        "store/",
        "common/",
        "base/",
        "client/",
        "ui/",
        "webkit/",
      ],
    ],
  ]);
  static readonly bareErrorRootClassFile = "base/akanError.ts";

  //? Rules this repository holds its own framework to: no workspace has a package they measure, so none is told of them.
  static readonly repoOnlyRules: ReadonlySet<string> = new Set(["akan.error.bare-error"]);

  static holdsBareErrors(pkgName: string | null, pkgRelativePath: string) {
    const roots = pkgName === null ? undefined : MaintainabilityLimits.bareErrorRoots.get(pkgName);
    return (
      pkgRelativePath !== MaintainabilityLimits.bareErrorRootClassFile &&
      (roots ?? []).some((root) => pkgRelativePath.startsWith(root))
    );
  }

  static fileKindOf(sysRelativePath: string): FileKind | null {
    const kinds = Object.keys(MaintainabilityLimits.#maxLinesByKind) as FileKind[];
    const suffix = kinds.find((kind) => sysRelativePath.endsWith(kind));
    if (suffix) return suffix;
    if (!/\.tsx?$/.test(sysRelativePath) || MaintainabilityLimits.#isTest(sysRelativePath)) return null;
    return kinds.find((kind) => sysRelativePath.startsWith(kind)) ?? null;
  }

  static fileMaxLinesOf(sysRelativePath: string) {
    const kind = MaintainabilityLimits.fileKindOf(sysRelativePath);
    return kind ? MaintainabilityLimits.#maxLinesByKind[kind] : null;
  }

  static isReexportBarrel(file: string, content: string) {
    if (path.posix.basename(file) !== "index.ts") return false;
    return parseSourceWithoutParents(file, content, ts.ScriptKind.TS).statements.every((statement) =>
      ts.isExportDeclaration(statement),
    );
  }

  static lineCountOf(content: string) {
    return AbstractDoc.lineCountOf(content);
  }

  //? Under `lib/` only the `.tsx` components run in the browser; `ui/` and `webkit/` run there whole.
  static isClientCode(sysRelativePath: string) {
    if (MaintainabilityLimits.#isTest(sysRelativePath)) return false;
    if (sysRelativePath.startsWith("lib/")) return sysRelativePath.endsWith(".tsx");
    return /^(ui|webkit)\/.+\.tsx?$/.test(sysRelativePath) && !sysRelativePath.endsWith(".d.ts");
  }

  static isPackageSource(pkgRelativePath: string) {
    return (
      /\.tsx?$/.test(pkgRelativePath) &&
      !pkgRelativePath.endsWith(".d.ts") &&
      !/(^|\/)(examples|test|tests|__tests__|__fixtures__|__mocks__)\//.test(pkgRelativePath) &&
      !/\.(test|spec|fixture|instance|bench)\.tsx?$/.test(pkgRelativePath)
    );
  }

  static #isTest(sysRelativePath: string) {
    return /\.(test|spec)\.tsx?$/.test(sysRelativePath);
  }
}
