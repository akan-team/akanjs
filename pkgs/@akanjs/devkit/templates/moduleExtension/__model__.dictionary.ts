import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
}
interface Options {
  languages?: readonly string[];
}
export default function getContent(
  scanInfo: AppInfo | LibInfo | null,
  { Model, model }: Dict,
  { languages = ["en", "ko"] }: Options = {},
) {
  const { own, specifier } = ownImportOf(model, ["dictionary", "modelDictionary"]);
  return `import { modelDictionary } from "akanjs/dictionary";

import { ${specifier} } from "../__lib/lib.dictionary";
${FmtForm.importFrom([Model, `${Model}Insight`], `./${model}.constant`, { typeOnly: true })}
${FmtForm.importFrom([`${Model}Filter`], `./${model}.document`, { typeOnly: true })}
${FmtForm.importFrom([`${Model}Endpoint`, `${Model}Slice`], `./${model}.signal`, { typeOnly: true })}

export const dictionary = modelDictionary(${FmtForm.list(languages)}, ...${own}.dictionaries)
  .model<${Model}>((t) => ({}))
  .insight<${Model}Insight>((t) => ({}))
  .query<${Model}Filter>((fn) => ({}))
  .sort<${Model}Filter>((t) => ({}))
  .slice<${Model}Slice>((fn) => ({}))
  .endpoint<${Model}Endpoint>((fn) => ({}))
  .error({})
  .translate({});
`;
}
