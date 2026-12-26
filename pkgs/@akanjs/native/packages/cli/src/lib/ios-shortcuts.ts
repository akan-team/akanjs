import { resolve } from "node:path";
import { listedShortcut } from "../../../core/src/shortcuts.ts";
import type { ShortcutConfig } from "../config.ts";
import { readPng } from "./icons.ts";
import { contain, isOpaque } from "./image.ts";
import { log } from "./log.ts";
import { type PlistValue, toPlist } from "./plist.ts";
import { encodePng } from "./png.ts";
import { APP_NAME, shortcutTitleIn } from "./shortcuts.ts";
import { swiftString } from "./widgets.ts";

const TITLES = "AkanShortcuts";
const imageName = (id: string) => `akan-shortcut-${id}`;
//? A person's automation in the Shortcuts app names the intent by its type, so that follows the id, not the place.
const intentName = (id: string) => `AkanShortcut_${id.replaceAll("-", "_")}`;

/** The entries Siri and Spotlight know, too. */
export const spokenShortcuts = (shortcuts: readonly ShortcutConfig[] = []) =>
  shortcuts.filter(({ phrases }) => phrases && Object.keys(phrases).length);

/** What the Info.plist says of them. The titles are the first language's, which InfoPlist.strings translates. */
export function appleShortcuts(
  shortcuts: readonly ShortcutConfig[] = [],
  locales: readonly string[] = [],
): Record<string, PlistValue> {
  if (!shortcuts.length) return {};
  return {
    UIApplicationShortcutItems: shortcuts.map((entry) => ({
      UIApplicationShortcutItemType: listedShortcut(entry.id),
      UIApplicationShortcutItemTitle: shortcutTitleIn(entry, undefined, locales),
      ...(entry.icon?.symbol
        ? { UIApplicationShortcutItemIconSymbolName: entry.icon.symbol }
        : entry.icon?.image
          ? { UIApplicationShortcutItemIconFile: imageName(entry.id) }
          : {}),
      UIApplicationShortcutItemUserInfo: { url: entry.url },
    })),
  };
}

/** One phrase of the first language for each place, or another language's where the first has fewer. */
function phraseKeys(phrases: Record<string, string[]>, first: string): string[] {
  const own = phrases[first] ?? [];
  const longest = Object.values(phrases).reduce((most, list) => (list.length > most.length ? list : most), own);
  return longest.map((phrase, i) => own[i] ?? phrase);
}

/** An App Intent for each entry with phrases, and the provider that gives them to the system. */
export function shortcutIntents(shortcuts: readonly ShortcutConfig[], locales: readonly string[]): string {
  const [first = "en"] = locales;
  const spoken = spokenShortcuts(shortcuts);
  const title = (entry: ShortcutConfig) =>
    `LocalizedStringResource(${swiftString(shortcutTitleIn(entry, undefined, locales))}, table: "${TITLES}")`;
  const intents = spoken.map((entry) =>
    [
      `struct ${intentName(entry.id)}: AppIntent {`,
      `    static let title = ${title(entry)}`,
      "    static let openAppWhenRun = true",
      "",
      "    @MainActor func perform() async throws -> some IntentResult {",
      `        ShortcutTaps.open(${swiftString(entry.url)})`,
      "        return .result()",
      "    }",
      "}",
      "",
    ].join("\n"),
  );
  const provided = spoken.map((entry) => {
    const phrases = phraseKeys(entry.phrases ?? {}, first).map((phrase) =>
      swiftString(phrase).replace(APP_NAME, "\\(.applicationName)"),
    );
    return `        AppShortcut(intent: ${intentName(entry.id)}(), phrases: [${phrases.join(", ")}], shortTitle: ${title(entry)}, systemImageName: ${swiftString(entry.icon?.symbol ?? "app")})`;
  });
  return [
    "// Generated from native.shortcuts.",
    "import AppIntents",
    "",
    ...intents,
    "struct AkanAppShortcuts: AppShortcutsProvider {",
    "    static var appShortcuts: [AppShortcut] {",
    ...provided,
    "    }",
    "}",
    "",
  ].join("\n");
}

/** The `.lproj` files of the app's bundle, by their path in it. */
export function shortcutStrings(shortcuts: readonly ShortcutConfig[], locales: readonly string[]): Map<string, string> {
  const files = new Map<string, string>();
  const [first = "en"] = locales;
  const spoken = spokenShortcuts(shortcuts);
  const isTranslated = shortcuts.some(({ title }) => typeof title !== "string");
  const spokenName = (phrase: string) => phrase.replace(APP_NAME, () => `\${applicationName}`);
  for (const locale of locales) {
    const titles = (entries: readonly ShortcutConfig[]) =>
      toPlist(
        Object.fromEntries(
          entries.map((entry) => [shortcutTitleIn(entry, undefined, locales), shortcutTitleIn(entry, locale, locales)]),
        ),
      );
    if (isTranslated) files.set(`${locale}.lproj/InfoPlist.strings`, titles(shortcuts));
    if (!spoken.length) continue;
    files.set(`${locale}.lproj/${TITLES}.strings`, titles(spoken));
    const phrases = spoken.flatMap(({ phrases: all = {} }) => {
      const said = all[locale] ?? all[first] ?? [];
      return phraseKeys(all, first).map((key, i) => [spokenName(key), spokenName(said[i] ?? said.at(-1) ?? key)]);
    });
    files.set(`${locale}.lproj/AppShortcuts.strings`, toPlist(Object.fromEntries(phrases)));
  }
  return files;
}

/** iOS draws the shape of the picture in one color of its own, 35 points wide. A symbol comes before it. */
export function shortcutImages(shortcuts: readonly ShortcutConfig[], appDir: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const { id, icon } of shortcuts) {
    if (!icon?.image || icon.symbol) continue;
    const image = readPng(resolve(appDir, icon.image), `the icon of shortcut "${id}"`);
    if (isOpaque(image))
      log.warn(
        `shortcut "${id}": an iPhone draws only the shape of ${icon.image}, which fills its whole square. Add icon.symbol, or a picture with a transparent background`,
      );
    for (const scale of [2, 3])
      files.set(`${imageName(id)}@${scale}x.png`, encodePng(contain(image, 35 * scale, 35 * scale)));
  }
  return files;
}
