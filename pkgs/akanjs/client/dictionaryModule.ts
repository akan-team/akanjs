import { getMountPath } from "akanjs/base";
import type { Dictionary } from "./translatorState";

export interface DictionaryModule {
  lang: string;
  default: Dictionary;
  parts?: Record<string, string>;
  //? Where the dictionary is cut by route: the build's group table, which every file cut from one page file names.
  table?: string;
  //? Set on a route's file, which holds these groups only; a page file, holding every group, has none.
  groups?: string[];
  //? Files holding only the error texts of `groups`: nothing shows one before a call fails, so they load once idle.
  later?: string[];
  //? Set on a part file (the API descriptions): it merges onto the build whose files name it in `parts`.
  part?: string;
}

const held = new Map<string, unknown>();
let retrySeq = 0;

//? A browser keeps a failed module fetch in its module map, so the retry imports the same file under a fresh query, and
//? one that came is kept here: its own address would fail again.
export const importDictionaryModule = async <Module = DictionaryModule>(url: string): Promise<Module> => {
  const served = url.startsWith("/") && !url.startsWith("//") ? `${getMountPath()}${url}` : url;
  if (!held.has(url)) held.set(url, await import(served).catch(() => import(`${served}?retry=${++retrySeq}`)));
  return held.get(url) as Module;
};
