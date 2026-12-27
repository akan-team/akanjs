import { isAppPath, type ListedShortcut } from "../../../core/src/shortcuts.ts";
import type { ShortcutConfig } from "../config.ts";
import { CliError } from "./log.ts";
import type { Project } from "./project.ts";

//? Apple takes ten App Shortcuts from an app; a phone shows four of the list.
const MAX_SHORTCUTS = 10;
const ID = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?$/;
export const APP_NAME = "{app}";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isLine = (text: unknown): text is string => typeof text === "string" && !!text.trim() && !/[\r\n]/.test(text);

function languageProblems(
  at: string,
  texts: Record<string, unknown>,
  locales: readonly string[],
  problemOf: (text: unknown) => string | null,
): string[] {
  const [first = "en"] = locales;
  return [
    ...(Object.hasOwn(texts, first) ? [] : [`${at}.${first} is missing: it is the app's first language`]),
    ...Object.entries(texts).flatMap(([locale, text]) => {
      if (!locales.includes(locale))
        return [`${at}.${locale}: the app has no such language, only ${locales.join(", ")}`];
      const problem = problemOf(text);
      return problem ? [`${at}.${locale} ${problem}`] : [];
    }),
  ];
}

function phraseProblem(phrases: unknown): string | null {
  if (!Array.isArray(phrases) || !phrases.length) return `must be a list of phrases such as "New note in ${APP_NAME}"`;
  const wrong = phrases.find((phrase) => !isLine(phrase) || phrase.split(APP_NAME).length !== 2);
  return wrong === undefined
    ? null
    : `holds ${JSON.stringify(wrong)}: a phrase names the app once, as ${APP_NAME}, or Siri does not take it`;
}

function entryProblems(at: string, entry: Partial<ShortcutConfig>, locales: readonly string[]): string[] {
  const { id, title, icon, url, phrases } = entry;
  const problems: string[] = [];
  if (typeof id !== "string" || !ID.test(id))
    problems.push(`${at}.id: ${JSON.stringify(id)} must be letters, digits and dashes, at most 40`);
  if (isRecord(title))
    problems.push(
      ...languageProblems(`${at}.title`, title, locales, (text) => (isLine(text) ? null : "must be one line of text")),
    );
  else if (!isLine(title)) problems.push(`${at}.title must be what the person reads, e.g. "New note"`);
  if (!isAppPath(url))
    problems.push(`${at}.url: ${JSON.stringify(url)} must be a page of the app, such as "/note/new"`);
  if (icon !== undefined && !isRecord(icon)) problems.push(`${at}.icon must be an object with image, symbol or both`);
  else if (icon?.image !== undefined && !(typeof icon.image === "string" && icon.image.endsWith(".png")))
    problems.push(`${at}.icon.image must be a path to a .png`);
  else if (icon?.symbol !== undefined && !isLine(icon.symbol))
    problems.push(`${at}.icon.symbol must name an SF Symbol such as "square.and.pencil"`);
  if (phrases !== undefined && !isRecord(phrases))
    problems.push(`${at}.phrases must hold a list for each language: { en: ["New note in ${APP_NAME}"] }`);
  else if (phrases) problems.push(...languageProblems(`${at}.phrases`, phrases, locales, phraseProblem));
  return problems;
}

export function shortcutProblems(shortcuts: unknown, locales: readonly string[] = ["en"]): string[] {
  if (shortcuts === undefined) return [];
  if (!Array.isArray(shortcuts)) return ["shortcuts must be a list"];
  const problems = shortcuts.flatMap((entry: unknown, i) =>
    isRecord(entry) ? entryProblems(`shortcuts[${i}]`, entry, locales) : [`shortcuts[${i}] must be an object`],
  );
  if (shortcuts.length > MAX_SHORTCUTS)
    problems.push(`shortcuts holds ${shortcuts.length} entries; an app may list ${MAX_SHORTCUTS}`);
  return problems.length ? problems : repeated(shortcuts as ShortcutConfig[], locales);
}

/** Two entries a system could not tell apart: iOS translates a title by its text, and files are named by the id. */
function repeated(shortcuts: readonly ShortcutConfig[], locales: readonly string[]): string[] {
  const names = {
    id: (entry: ShortcutConfig) => entry.id.toLowerCase(),
    title: (entry: ShortcutConfig) => shortcutTitleIn(entry, undefined, locales),
  };
  return Object.entries(names).flatMap(([name, of]) => {
    const all = shortcuts.map(of);
    return all.flatMap((value, i) =>
      all.indexOf(value) < i ? [`shortcuts[${i}].${name}: ${JSON.stringify(value)} is another entry's already`] : [],
    );
  });
}

/** The entries a build puts into the app, which has the plugin that opens them. */
export function builtShortcuts({ config, plugins }: Pick<Project, "config" | "plugins">): readonly ShortcutConfig[] {
  const { shortcuts = [] } = config;
  if (shortcuts.length && !plugins.some(({ manifest }) => manifest.id === "shortcuts"))
    throw new CliError('shortcuts need the shortcuts plugin: add "shortcuts" to plugins');
  return shortcuts;
}

/** In the app's first language where the asked one has none. */
export function shortcutTitleIn(
  { title }: ShortcutConfig,
  locale: string | undefined,
  [first = "en"]: readonly string[],
): string {
  return typeof title === "string" ? title : ((locale && title[locale]) ?? title[first] ?? "");
}

/** What the desktop app reads, in shell.json. */
export const desktopShortcuts = (shortcuts: readonly ShortcutConfig[], locales: readonly string[]): ListedShortcut[] =>
  shortcuts.map((entry) => {
    const { id, title, url } = entry;
    const others = typeof title === "string" ? [] : Object.entries(title).filter(([locale]) => locale !== locales[0]);
    return {
      id,
      title: shortcutTitleIn(entry, undefined, locales),
      ...(others.length ? { titles: Object.fromEntries(others) } : {}),
      url,
    };
  });
