// The shortcuts of native.shortcuts, as the build resolves them and the desktop app reads them.

/** A shortcut of `native.shortcuts` as the running desktop app reads it. */
export interface ListedShortcut {
  id: string;
  /** In the app's first language. */
  title: string;
  /** In its other languages. */
  titles?: Record<string, string>;
  /** A path of the app. */
  url: string;
}

//? A desktop app is started with a shortcut's name, never with an address: any program may start it with an argument of
//? its own, and gets no further than the pages the app listed itself.
/** @internal */
export const listedShortcut = (id: string) => `app:${id}`;
/** @internal A page's own id may hold a space or a quote, which a command line would have to escape. */
export const pageShortcut = (id: string) => `page:${encodeURIComponent(id)}`;

/** @internal What Windows and Linux start the app with. */
export const SHORTCUT_ARGUMENT = "--akan-shortcut=";

/** @internal A browser reads `/\` as `//`, which starts the address of another site. */
export const isAppPath = (url: unknown): url is string => typeof url === "string" && /^\/(?![/\\])\S*$/.test(url);

/** @internal The title in the first of the person's languages the app has, else in the app's own first one. */
export function shortcutTitle({ title, titles = {} }: ListedShortcut, language: string): string {
  const wanted = language.toLowerCase();
  const same = (match: (locale: string) => boolean) =>
    Object.keys(titles).find((locale) => match(locale.toLowerCase()));
  const found = same((locale) => locale === wanted) ?? same((locale) => locale === wanted.split("-", 1)[0]);
  return (found && titles[found]) ?? title;
}
