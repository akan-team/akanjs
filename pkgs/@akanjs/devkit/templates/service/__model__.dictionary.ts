import type { AppInfo, LibInfo } from "akanjs";
import { FmtForm } from "../fmtForm";

interface Dict {
  Model: string;
  model: string;
  serverMode?: string;
}
interface Options {
  languages?: readonly string[];
}

export default function getContent(
  scanInfo: AppInfo | LibInfo | null,
  dict: Dict,
  { languages = ["en", "ko"] }: Options = {},
) {
  const { Model, model } = dict;
  const signalPath = dict.serverMode === "batch" ? `./${model}.signal` : "../sig";
  return `import { serviceDictionary } from "akanjs/dictionary";

import type { ${Model}Endpoint } from "${signalPath}";

export const dictionary = serviceDictionary(${FmtForm.list(languages)})
  .endpoint<${Model}Endpoint>((fn) => ({}))
  .error({})
  .translate({});
`;
}
