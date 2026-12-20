import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";

interface Dict {
  Model: string;
  model: string;
  serverMode?: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const args =
    dict.serverMode === "batch"
      ? [`"${dict.model}" as const`, `{ serverMode: "batch" }`, "() => ({})"]
      : [`"${dict.model}" as const`, "({ use, service, env, signal }) => ({})"];
  return `import { serve } from "akanjs/service";

${FmtForm.callArgs("", `export class ${dict.Model}Service extends serve`, args, " {}")}
`;
}
