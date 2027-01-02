import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, { Model, model }: Dict) {
  const { own, specifier } = ownImportOf(model, ["serve"]);
  return `import { serve } from "akanjs/service";

import { ${specifier} } from "../__lib/lib.service";
import * as db from "../db";

${FmtForm.callArgs("", `export class ${Model}Service extends serve`, [`db.${model}`, "({ use, service }) => ({})", `...${own}.services`], " {}")}
`;
}
