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
  //? Files holding only error texts the page may come to show: nothing shows one before a call fails, so they load once idle.
  later?: string[];
  //? Set on a page's list, which holds no text itself: what its parts opened by `import()` load, by the id each asks by,
  //? and the error texts of each, which load once idle too.
  late?: Record<string, string[]>;
  lateErrors?: Record<string, string[]>;
  //? Set on a part file (the API descriptions): it merges onto the build whose files name it in `parts`.
  part?: string;
}

let retrySeq = 0;

//? A browser keeps a failed module fetch in its module map, so the retry imports the same file under a fresh query.
export const importDictionaryModule = async <Module = DictionaryModule>(url: string): Promise<Module> => {
  const served = url.startsWith("/") && !url.startsWith("//") ? `${getMountPath()}${url}` : url;
  try {
    return (await import(served)) as Module;
  } catch {
    return (await import(`${served}?retry=${++retrySeq}`)) as Module;
  }
};
