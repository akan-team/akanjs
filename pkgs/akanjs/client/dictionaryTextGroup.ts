/** @internal */
export type DictionaryTextKind = "error" | "desc";

//* The group of dictionary texts a key is loaded with: a module's labels (`user`), its errors (`user#error`) or its
//* descriptions (`user#desc`). The build cuts files by it and the browser asks for them by it.
//? The framework's own errors stay with its labels: they are what a page shows when no other text can be fetched. An
//? endpoint's description has a file of its own (`parts.api`).
/** @internal */
export const dictionaryTextGroupOf = (key: string): string => {
  const [module = "", section, ...rest] = key.split(".");
  if (section === undefined) return "";
  if (!rest.length || module === "base" || section === "signal" || /\s/.test(key)) return module;
  if (section === "error") return `${module}#error`;
  return rest.at(-1) === "desc" ? `${module}#desc` : module;
};

/**
 * The global a page's `import()` calls with its part's id: the build writes the call, the browser client answers it.
 * @internal
 */
export const lateTextsGlobal = "__AKAN_LATE_TEXTS__";

/**
 * Where a CSR build's entry names the descriptions its first files can show, which no `import()` opens.
 * @internal
 */
export const startTextsGlobal = "__AKAN_START_TEXTS__";

/**
 * Every text of a locale, at the one address each build writes it to: a tab left open finds it once its own are gone.
 * @internal
 */
export const currentTextsUrlOf = (lang: string): string => `/_akan/dict/${lang}.json`;
