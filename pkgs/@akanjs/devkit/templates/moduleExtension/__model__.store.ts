import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
}
interface Options {
  states: readonly string[];
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, { Model, model }: Dict, { states }: Options) {
  const { own, specifier } = ownImportOf(model, ["sig", "store"]);
  const state = ["// state", ...states.map((name) => `${name}: new cnst.${Model}(),`)].map((line) => `  ${line}\n`);
  return `import { store } from "akanjs/store";

import { ${specifier} } from "../__lib/lib.store";
${states.length ? 'import * as cnst from "../cnst";\n' : ""}import { sig } from "../useClient";

${FmtForm.callArgs("", `export class ${Model}Store extends store`, [`sig.${model}`, `() => ({\n${state.join("")}})`, `...${own}.stores`], " {")}
  // action
}
`;
}
