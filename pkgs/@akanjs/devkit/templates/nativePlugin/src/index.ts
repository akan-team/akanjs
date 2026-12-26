import type { AppInfo, LibInfo } from "akanjs";

interface Dict {
  id: string;
  Plugin: string;
  plugin: string;
}

export default function getContent(scanInfo: AppInfo | LibInfo | null, { id, Plugin, plugin }: Dict) {
  return `import { definePlugin } from "akanjs/client/native";

export interface ${Plugin}Api {
  start(): Promise<void>;
}

export const ${plugin} = definePlugin<${Plugin}Api>("${id}", { methods: ["start"] });
`;
}
