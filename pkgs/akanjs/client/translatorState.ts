export interface Dictionary {
  [key: string]: {
    [key: string]: unknown;
  };
}
export interface AllDictionary {
  [key: string]: Dictionary;
}

export interface TranslatorGroups {
  pending(lang: string, key: string): Promise<boolean> | null;
  /** `""` while the key's text is on its way, the key to show instead once it did not come; else `undefined`. */
  missed(lang: string, key: string): string | undefined;
}

export interface TranslatorLocales {
  /** `null` when the locale's texts are in or no file holds them; else `true` once they are, `false` when it failed. */
  pending(lang: string): Promise<boolean> | null;
}

interface TranslatorStateValue {
  langDictionaryMap: Map<string, Dictionary>;
  // A seeded snapshot is one reference per build, so a repeat seed skips the merge.
  seededDicts: WeakSet<object>;
  // The snapshot each locale was last replaced with: a tab may get an older build's dictionary back mid-deploy.
  replacedByLang: Map<string, object>;
  // Browser-only: each locale's texts of the builds before its snapshot's, for the page still on the screen.
  formerByLang: Map<string, Dictionary>;
  // The files each locale's snapshot left out, by name, merged where a page shows them (`DictionaryPart`).
  partsByLang: Map<string, Record<string, string> | undefined>;
  // The table naming the route file of each of the locale's groups, for a key whose group no loaded file holds.
  tableByLang: Map<string, string | undefined>;
  //? A slot, not an import in `Translator`: that would bundle the dictionary loader into every page's chunks.
  groups?: TranslatorGroups;
  //? A slot too, set by a CSR bundle whose build left the texts out for a file per locale (`CsrDictionary`).
  locales?: TranslatorLocales;
  // Counts page dictionary loads, one per navigation: a part that failed to load is tried again at the next one.
  loadSeq?: number;
  // Browser-only: never written on the server, where concurrent requests share this state.
  activeLocale?: string;
  // Browser-only copy of the server-resolved path, so the first client render matches SSR.
  activePath?: string;
  // The URL path of the CSR stack entry whose route render is running: a pushed entry renders before the URL moves.
  renderPath?: string;
}

const translatorStateKey = "__AKAN_TRANSLATOR_STATE__";

//? Kept free of imports, unlike `Translator`: the RSC client entry writes a loaded dictionary through it, and
//? `Translator` would bundle `akanjs/common` into that entry.
export class TranslatorState {
  static get(): TranslatorStateValue {
    const globalScope = globalThis as typeof globalThis & { [translatorStateKey]?: TranslatorStateValue };
    globalScope[translatorStateKey] ??= {
      langDictionaryMap: new Map<string, Dictionary>(),
      seededDicts: new WeakSet<object>(),
      replacedByLang: new Map<string, object>(),
      formerByLang: new Map<string, Dictionary>(),
      partsByLang: new Map<string, Record<string, string> | undefined>(),
      tableByLang: new Map<string, string | undefined>(),
    };
    return globalScope[translatorStateKey];
  }
  static replace(lang: string, dict: Dictionary | undefined, parts?: Record<string, string>, table?: string) {
    if (!dict) return;
    const state = TranslatorState.get();
    if (state.replacedByLang.get(lang) === dict) return;
    state.seededDicts.add(dict);
    state.replacedByLang.set(lang, dict);
    state.langDictionaryMap.set(lang, { ...dict });
    state.partsByLang.set(lang, parts);
    state.tableByLang.set(lang, table);
  }
}
