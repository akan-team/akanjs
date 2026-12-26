// The app's shortcuts (native.shortcuts) on Windows and Linux, which start the app with the shortcut's name as its one
// argument. macOS hands a chosen item of the Dock menu to the running app.

import { type ListedShortcut, listedShortcut, SHORTCUT_ARGUMENT } from "../../core/src/shortcuts.ts";

/** The shortcut a launch's arguments (without the executable) name, or null. */
export function shortcutArgument(args: readonly string[]): string | null {
  const [only = "", ...others] = args;
  return !others.length && only.startsWith(SHORTCUT_ARGUMENT) ? only.slice(SHORTCUT_ARGUMENT.length) : null;
}

/** A locale as a desktop entry names it: `ko`, `pt_BR`, `zh_TW` for `zh-Hant`. */
function entryLocale(tag: string): string {
  const { language, script, region } = new Intl.Locale(tag);
  return script || region ? `${language}_${region ?? new Intl.Locale(tag).maximize().region}` : language;
}

const entryValue = (text: string) => text.replace(/\\/g, "\\\\");

/**
 * The actions of a desktop entry. `key` stands in its main group and `groups` after it; each group ends with an Exec
 * that `exec` writes, given the argument.
 */
export function entryActions(shortcuts: readonly ListedShortcut[], exec: (argument: string) => string) {
  return {
    key: shortcuts.length ? [`Actions=${shortcuts.map(({ id }) => `${id};`).join("")}`] : [],
    groups: shortcuts.flatMap(({ id, title, titles = {} }) => [
      "",
      `[Desktop Action ${id}]`,
      `Name=${entryValue(title)}`,
      ...Object.entries(titles).map(([locale, text]) => `Name[${entryLocale(locale)}]=${entryValue(text)}`),
      `Exec=${exec(`${SHORTCUT_ARGUMENT}${listedShortcut(id)}`)}`,
    ]),
  };
}
