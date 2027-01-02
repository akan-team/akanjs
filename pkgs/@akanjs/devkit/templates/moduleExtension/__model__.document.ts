import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, { Model, model }: Dict) {
  const { own, specifier } = ownImportOf(model, ["by", "from", "into"]);
  return `import { by, from, into } from "akanjs/document";

import { ${specifier} } from "../__lib/lib.document";
import * as cnst from "../cnst";

${FmtForm.callArgs("", `export class ${Model}Filter extends from`, [`cnst.${Model}`, "(filter) => ({\n  query: {},\n  sort: {},\n})", `...${own}.filters`], " {}")}

${FmtForm.callArgs("", `export class ${Model} extends by`, [`cnst.${Model}`, `...${own}.docs`], " {}")}

${FmtForm.callArgs("", `export class ${Model}Model extends into`, [Model, `${Model}Filter`, `cnst.${model}`, "() => ({})", `...${own}.models`], " {}")}
`;
}
