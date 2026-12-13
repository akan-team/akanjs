import type { AppInfo, LibInfo } from "akanjs";

interface Dict {
  Model: string;
  model: string;
  serverMode?: string;
}
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict) {
  const { Model, model } = dict;
  const signalPath = dict.serverMode === "batch" ? `./${model}.signal` : "../sig";
  return `import { serviceDictionary } from "akanjs/dictionary";

import type { ${Model}Endpoint } from "${signalPath}";

export const dictionary = serviceDictionary(["en", "ko"])
  .endpoint<${Model}Endpoint>((fn) => ({}))
  .error({})
  .translate({});
`;
}
