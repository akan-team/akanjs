/** @internal One text, or one for each language of the app. */
export type NoticeButtonTitle = string | Record<string, string>;

const titleIn = (language: string, title: NoticeButtonTitle) =>
  typeof title === "string"
    ? title
    : (title[language] ?? title[language.split("-", 1)[0] ?? ""] ?? Object.values(title)[0] ?? "");

/** @internal The buttons a system draws, each title in one language. */
export const drawnButtons = <Button extends { title: NoticeButtonTitle }>(
  buttons: readonly (Button | undefined)[],
  language: string,
) => buttons.flatMap((button) => (button ? [{ ...button, title: titleIn(language, button.title) }] : []));
