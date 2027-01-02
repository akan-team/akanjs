import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { compareImportPaths } from "../importOrder";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
}
interface Options {
  guards: { entries: [verb: string, guard: string][]; imports: Record<string, string[]> };
}
export default function getContent(
  scanInfo: AppInfo | LibInfo | null,
  { Model, model }: Dict,
  { guards: { entries, imports } }: Options,
) {
  const factories = ["endpoint", "internal", "slice"];
  const { own, specifier } = ownImportOf(model, factories);
  const names = { ...imports, "akanjs/signal": [...factories, ...(imports["akanjs/signal"] ?? [])] };
  const packages = Object.entries(names)
    .toSorted(([a], [b]) => compareImportPaths(a, b))
    .map(([source, specifiers]) => FmtForm.importFrom(specifiers, source));
  const guards = entries.map(([verb, guard]) => `    ${verb}: ${guard},`).join("\n");
  return `${packages.join("\n")}

import { ${specifier} } from "../__lib/lib.signal";
import * as srv from "../srv";

${FmtForm.callArgs("", `export class ${Model}Internal extends internal`, [`srv.${model}`, "({ interval }) => ({})", `...${own}.internals`], " {}")}

${FmtForm.callArgs("", `export class ${Model}Slice extends slice`, [`srv.${model}`, `{\n  guards: {\n${guards}\n  },\n}`, "(init) => ({})", `...${own}.slices`], " {}")}

${FmtForm.callArgs("", `export class ${Model}Endpoint extends endpoint`, [`srv.${model}`, "({ query, mutation }) => ({})", `...${own}.endpoints`], " {}")}
`;
}
