import { Translator } from "akanjs/client";

//? Called by its own name with a key only known at run time, it makes the build ship every text with each page.
const { translateByLocale: textOf } = Translator;

export const lateText = async (key: string, data?: Record<string, string | number>) => {
  const lang = Translator.getActiveLocale() ?? "ko";
  await Translator.ready(lang, key);
  return textOf(lang, key, data);
};

//? An action's own toast is gone in seconds at the top of the screen, under a phone's status bar too, so a dialog
//? that asked for the act keeps the refusal where the member pressed.
export const refusalOf = async (error: unknown) => {
  const key = error instanceof Error ? error.message : String(error);
  const data = Object.fromEntries(
    Object.entries((error as { data?: Record<string, unknown> } | null)?.data ?? {}).filter(
      (entry): entry is [string, string | number] => ["string", "number"].includes(typeof entry[1]),
    ),
  );
  return await lateText(key, data);
};
