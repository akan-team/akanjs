import { type DictionaryModule, importDictionaryModule } from "./dictionaryModule";
import { DictionaryPart } from "./dictionaryPart";
import { type Dictionary, TranslatorState } from "./translatorState";

//? What a page file's snapshot is marked with: it holds every group, and a route's file adds nothing to it.
const everyGroup = "*";
const markOfPart = (part: string) => `import ${part}`;
export const markOfOtherBuild = "import";
//? By the locale's snapshot: read from the files merged, since a part file (the API descriptions) puts `signal` under
//? modules whose texts it does not hold.
const groupsBySnapshot = new WeakMap<object, Set<string>>();
const appliedSeqByLang = new Map<string, number>();
const laterUrls = new Set<string>();
//? By the build's group table: what a page names for a part holds with the files of every page of that build.
const lateByTable = new Map<string, Record<string, { texts: string[]; errors?: string[] }>>();
let loadSeq = 0;
const modules = new Map<string, unknown>();

//? Every navigation names the files its page shows, and one that came at its second try would fail at its own address.
export const keptDictionaryModule = async <Module = DictionaryModule>(url: string): Promise<Module> => {
  const kept = modules.get(url) ?? (await importDictionaryModule(url));
  modules.set(url, kept);
  return kept as Module;
};

interface AskedPage {
  lang: string;
  failed?: PromiseRejectedResult;
  put: () => void;
  finds: (group: string) => boolean;
  textsOf: (part: string) => string[];
}

//? Its state is this module's: only the entry of a page or of a CSR bundle holds a copy.
export class DictionaryAsset {
  //? One page file, or a route's files, comma-separated as the document and the RSC response name them.
  static async load(urls: string | null | undefined): Promise<void> {
    if (!urls) return;
    const page = await DictionaryAsset.ask(urls);
    page.put();
    if (page.failed) throw page.failed.reason;
  }

  //? Another build's page file takes the texts of the screen away, so a caller may put it in later than it came.
  static async ask(urls: string): Promise<AskedPage> {
    const seq = ++loadSeq;
    TranslatorState.get().loadSeq = seq;
    const loaded = await Promise.allSettled(
      urls.split(",").map(async (url) => ({ url, file: await keptDictionaryModule(url) })),
    );
    const files = loaded.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const { lang = "", table = "" } = files[0]?.file ?? {};
    const finds = (group: string) =>
      TranslatorState.get().tableByLang.get(lang) === table && DictionaryAsset.holdsGroup(lang, group);
    const isWhole = files.some(({ file }) => file.default && !file.groups && !file.part);
    const late = Object.assign({}, ...files.map(({ file }) => file.late)) as Record<string, string[]>;
    return {
      lang,
      failed: loaded.find((result) => result.status === "rejected"),
      put: () => {
        for (const { url, file } of files) DictionaryAsset.#apply(url, file, seq);
      },
      finds,
      textsOf: (part) =>
        isWhole || finds(everyGroup) || finds(markOfPart(part))
          ? []
          : (late[part] ?? lateByTable.get(table)?.[part]?.texts ?? []),
    };
  }

  //? A CSR page turns with no page file to ask for: counted as one, so a part that failed is tried again on it.
  static moved(): void {
    TranslatorState.get().loadSeq = ++loadSeq;
  }

  //? A route file asked for by a key the build did not count: merged only onto the build its locale already holds.
  static async add(url: string): Promise<boolean> {
    //? One that is here goes in before the call returns, so nothing is drawn between it and what went in just before.
    const kept = modules.get(url) as DictionaryModule | undefined;
    return DictionaryAsset.#apply(url, kept ?? (await keptDictionaryModule(url)), null);
  }

  //* The texts a file opened by `import()` shows and its page left out, as the page's own list names their files.
  static async addPart(lang: string, part: string): Promise<void> {
    const { tableByLang, replacedByLang } = TranslatorState.get();
    const replaced = replacedByLang.get(lang);
    const late = lateByTable.get(tableByLang.get(lang) ?? "")?.[part];
    const mark = markOfPart(part);
    if (!replaced || !late || DictionaryAsset.holdsEveryGroup(lang) || DictionaryAsset.holdsGroup(lang, mark)) return;
    await Promise.all(late.texts.map((url) => DictionaryAsset.add(url)));
    DictionaryAsset.#markGroups(replaced, [mark]);
    for (const url of late.errors ?? []) laterUrls.add(url);
  }

  //? Another build's texts for a tab whose own files are gone. They go under the ones it holds, and its own go over them
  //? where that build comes back: either may name a text or a parameter the other does not have.
  static fill(lang: string, dictionary: Dictionary): void {
    const { langDictionaryMap, replacedByLang } = TranslatorState.get();
    const replaced = replacedByLang.get(lang);
    if (!replaced) return;
    langDictionaryMap.set(lang, DictionaryPart.mergeNode(dictionary, langDictionaryMap.get(lang) ?? {}) as Dictionary);
    DictionaryAsset.#markGroups(replaced, [markOfOtherBuild]);
  }

  static isFilled(lang: string): boolean {
    return DictionaryAsset.holdsGroup(lang, markOfOtherBuild);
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
    { lang, default: dictionary, parts, table, groups, later = [], late, lateErrors, part }: DictionaryModule,
    seq: number | null,
  ) {
    const translator = TranslatorState.get();
    const replaced = translator.replacedByLang.get(lang);
    if (part)
      return (
        !!replaced && DictionaryPart.urlOf(lang, part) === url && DictionaryPart.merge(lang, url, dictionary, replaced)
      );
    for (const file of later) laterUrls.add(file);
    if (!dictionary) {
      const named = Object.entries(late ?? {}).map(([id, texts]) => [id, { texts, errors: lateErrors?.[id] }]);
      if (table) lateByTable.set(table, { ...lateByTable.get(table), ...Object.fromEntries(named) });
      return true;
    }
    const sameBuild = !!table && !!replaced && translator.tableByLang.get(lang) === table;
    if (sameBuild && (groups || seq === null)) {
      if (!DictionaryAsset.holdsEveryGroup(lang) && DictionaryPart.merge(lang, url, dictionary, replaced))
        DictionaryAsset.#markGroups(replaced, groups ?? [everyGroup]);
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
    const { formerByLang, langDictionaryMap } = translator;
    const shown = langDictionaryMap.get(lang);
    if (shown) formerByLang.set(lang, DictionaryPart.mergeNode(formerByLang.get(lang) ?? {}, shown) as Dictionary);
    TranslatorState.replace(lang, base, parts, table);
    const merged = DictionaryPart.merge(lang, url, dictionary, base);
    if (merged) DictionaryAsset.#markGroups(base, groups);
    return merged;
  }
}
