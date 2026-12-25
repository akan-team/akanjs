import type { AppInfo, LibInfo } from "akanjs";
import { compareImportPaths } from "../importOrder";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { [key: string]: string } = {}) {
  if (!scanInfo) return null;
  const libs = scanInfo.getLibs();
  //? The spreads keep getLibs()'s dependency order, because a later spread overrides an earlier lib's keys.
  const imports = libs
    .toSorted(compareImportPaths)
    .map((lib) => `import { env as ${lib}Option } from "@libs/${lib}/server";`);
  const place = scanInfo.type === "app" ? "env.server.ts" : "env.server.testing.ts and env.server.example.ts";
  const header = `// akan sync writes this file over on every run, and git ignores it: your own options go in ${place}.\n`;
  return {
    filename: "env.server.type.ts",
    content: libs.length
      ? `${header}${imports.join("\n")}

export const libEnv = {
${libs.map((lib) => `  ...${lib}Option,`).join("\n")}
};
`
      : `${header}export const libEnv = {};\n`,
  };
}
