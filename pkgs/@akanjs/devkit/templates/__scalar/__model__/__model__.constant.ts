import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../../fmtForm";

interface Dict {
  model: string;
  Model: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  return `import { via } from "akanjs/constant";

${FmtForm.callArgs("", `export class ${dict.Model} extends via`, ["(field) => ({\n  field: field(String),\n})"], " {}")}
`;
}
