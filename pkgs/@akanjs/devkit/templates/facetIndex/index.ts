import type { SysExecutor } from "@akanjs/devkit/executors";
import type { AppInfo, LibInfo } from "akanjs";

interface Dict {
  [key: string]: string;
}

interface Options {
  exec?: SysExecutor;
  facet?: string;
}

export default async function getContent(scanInfo: AppInfo | LibInfo | null, dict: Dict = {}, options: Options = {}) {
  const { exec, facet } = options;
  if (!exec || !facet || !(await exec.exists(facet))) return null;
  return { filename: "index.ts", content: await exec.getFacetIndex(facet) };
}
