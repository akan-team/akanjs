import { type DictionaryModule, importDictionaryModule } from "./dictionaryModule";
import { DictionaryPart } from "./dictionaryPart";
import { TranslatorState } from "./translatorState";

//? What a page file's snapshot is marked with: it holds every group, and a route's file adds nothing to it.
const everyGroup = "*";
//? By the locale's snapshot: read from the files merged, since a part file (the API descriptions) puts `signal` under
//? modules whose texts it does not hold.
const groupsBySnapshot = new WeakMap<object, Set<string>>();
const appliedSeqByLang = new Map<string, number>();
const laterUrls = new Set<string>();
let loadSeq = 0;
const modules = new Map<string, unknown>();

//? Every navigation names the files its page shows, and one that came at its second try would fail at its own address.
export const keptDictionaryModule = async <Module = DictionaryModule>(url: string): Promise<Module> => {
  const kept = modules.get(url) ?? (await importDictionaryModule(url));
  modules.set(url, kept);
  return kept as Module;
};

//? Its state is this module's: only the entry of a page or of a CSR bundle holds a copy.
export class DictionaryAsset {
  //? One page file, or a route's files, comma-separated as the document and the RSC response name them.
  static async load(urls: string | null | undefined): Promise<void> {
    if (!urls) return;
    const seq = ++loadSeq;
    TranslatorState.get().loadSeq = seq;
    const list = urls.split(",");
    const loaded = await Promise.allSettled(list.map((url) => keptDictionaryModule(url)));
    list.forEach((url, idx) => {
      const result = loaded[idx];
      if (result?.status === "fulfilled") DictionaryAsset.#apply(url, result.value, seq);
    });
    const failed = loaded.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  //? A route file asked for by a key the build did not count: merged only onto the build its locale already holds.
  static async add(url: string): Promise<boolean> {
    return DictionaryAsset.#apply(url, await keptDictionaryModule(url), null);
  }

  static takeLater(): string[] {
    const urls = [...laterUrls];
    laterUrls.clear();
    return urls;
  }

  static holdsEveryGroup(lang: string): boolean {
    return DictionaryAsset.holdsGroup(lang, everyGroup);
  }

  static holdsGroup(lang: string, group: string): boolean {
    const replaced = TranslatorState.get().replacedByLang.get(lang);
    return !!replaced && !!groupsBySnapshot.get(replaced)?.has(group);
  }

  static #markGroups(snapshot: object, groups: readonly string[]) {
    const marked = groupsBySnapshot.get(snapshot) ?? new Set<string>();
    for (const group of groups) marked.add(group);
    groupsBySnapshot.set(snapshot, marked);
  }

  //? A route's files only ever add groups to their locale, so a file of the page that was left still merges; a page
  //? file, or another build's, replaces the locale, unless it was asked for before the one already applied.
  static #apply(
    url: string,
    { lang, default: dictionary, parts, table, groups, later = [], part }: DictionaryModule,
    seq: number | null,
  ) {
    const translator = TranslatorState.get();
    const replaced = translator.replacedByLang.get(lang);
    if (part)
      return (
        !!replaced && DictionaryPart.urlOf(lang, part) === url && DictionaryPart.merge(lang, url, dictionary, replaced)
      );
    for (const file of later) laterUrls.add(file);
    const sameBuild = !!table && !!replaced && translator.tableByLang.get(lang) === table;
    if (groups && sameBuild) {
      if (!DictionaryAsset.holdsEveryGroup(lang) && DictionaryPart.merge(lang, url, dictionary, replaced))
        DictionaryAsset.#markGroups(replaced, groups);
      return true;
    }
    if (seq === null || (appliedSeqByLang.get(lang) ?? 0) > seq) return false;
    appliedSeqByLang.set(lang, seq);
    if (!groups) {
      DictionaryAsset.#markGroups(dictionary, [everyGroup]);
      TranslatorState.replace(lang, dictionary, parts, table);
      return true;
    }
    const base = {};
    TranslatorState.replace(lang, base, parts, table);
    const merged = DictionaryPart.merge(lang, url, dictionary, base);
    if (merged) DictionaryAsset.#markGroups(base, groups);
    return merged;
  }
}
