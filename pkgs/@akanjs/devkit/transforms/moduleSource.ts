import { readFileSync } from "node:fs";

//? Bun on Windows holds a file open through an async read; one per module at once passes its 8,189-file limit (EMFILE).
export const readModuleSource = (filePath: string) => {
  const source = readFileSync(filePath, "utf8");
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
};
