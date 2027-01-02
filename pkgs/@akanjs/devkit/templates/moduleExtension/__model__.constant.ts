import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";
import { ownImportOf } from "../ownImport";

interface Dict {
  Model: string;
  model: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, { Model, model }: Dict) {
  const { own, specifier } = ownImportOf(model, ["via"]);
  const extend = (name: string, parents: string[], build: string, key: string) =>
    FmtForm.callArgs("", `export class ${name} extends via`, [...parents, build, `...${own}.${key}`], " {}");
  return `import { via } from "akanjs/constant";

import { ${specifier} } from "../__lib/lib.constant";

${extend(`${Model}Input`, [], "(field) => ({})", "inputs")}

${extend(`${Model}Object`, [`${Model}Input`], "(field) => ({})", "objects")}

${extend(`Light${Model}`, [`${Model}Object`, "[] as const"], "(resolve) => ({})", "lights")}

${extend(Model, [`${Model}Object`, `Light${Model}`], "(resolve) => ({})", "models")}

${extend(`${Model}Insight`, [Model], "(field) => ({})", "insights")}
`;
}
