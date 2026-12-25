export type DictionaryTextKind = "error" | "desc";

//* The group of dictionary texts a key is loaded with: a module's labels (`user`), its errors (`user#error`) or its
//* descriptions (`user#desc`). The build cuts files by it and the browser asks for them by it.
//? The framework's own errors stay with its labels: they are what a page shows when no other text can be fetched. An
//? endpoint's description has a file of its own (`parts.api`).
export const dictionaryTextGroupOf = (key: string): string => {
  const [module = "", section, ...rest] = key.split(".");
  if (section === undefined) return "";
  if (!rest.length || module === "base" || section === "signal" || /\s/.test(key)) return module;
  if (section === "error") return `${module}#error`;
  return rest.at(-1) === "desc" ? `${module}#desc` : module;
};

/** The global a page's `import()` calls with its part's id: the build writes the call, the browser client answers it. */
export const lateTextsGlobal = "__AKAN_LATE_TEXTS__";

/** Beside a build's group table: the text files of one part opened by `import()`, with the groups it needs of each. */
export const lateTextsUrlOf = (tableUrl: string, part: string): string =>
  tableUrl.replace("-groups-", "-late-").replace(/\.js$/, `-${part}.js`);
