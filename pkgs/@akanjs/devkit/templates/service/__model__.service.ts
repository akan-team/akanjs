import type { AppInfo, LibInfo } from "akanjs";
import { BiomeForm } from "../biomeForm";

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

${BiomeForm.callArgs("", `export class ${dict.Model}Service extends serve`, args, " {}")}
`;
}
