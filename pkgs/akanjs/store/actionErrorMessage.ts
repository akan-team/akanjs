import { AkanError } from "akanjs/base";
import { Translator } from "akanjs/client";
import { isRecord, Logger, type TextData } from "akanjs/common";
import { isFailedScript } from "../client/goneChunk";
import { pageLocale } from "../client/makePageProto";
import { asksForNewPage } from "../fetch/client/oldPage";
import { actionErrorKey } from "./actionErrorKey";

export const actionErrorDataOf = (error: unknown): TextData | undefined => {
  if (!isRecord(error) || !isRecord(error.data)) return undefined;
  const data = Object.fromEntries(
    Object.entries(error.data).filter((entry): entry is [string, string | number] =>
      ["string", "number"].includes(typeof entry[1]),
    ),
  );
  return Object.keys(data).length ? data : undefined;
};

//? The server names no key for a failure it hides and for a guard's refusal: both texts are English, for its log.
export const actionErrorTextKey = (error: unknown) => {
  if (isFailedScript(error)) return "base.loadFailed";
  const key = actionErrorKey(error);
  if (!isRecord(error) || typeof error.statusCode !== "number") return key;
  if (error.statusCode === 403 && key.startsWith("Access denied")) return "base.error.forbidden";
  return key === AkanError.reasonOf(error.statusCode) ? "base.error.requestFailed" : key;
};

export const actionErrorMessageOf = (error: unknown) => {
  const lang = pageLocale();
  return Translator.translateByLocale(lang, actionErrorTextKey(error), actionErrorDataOf(error));
};

//? Never throws or rejects: the caller is a failed action, whose own rejection must stay the one its caller sees.
export const showActionErrorMessage = (error: unknown, show: (content: string) => void, isPressed = true) => {
  const warn = (cause: unknown) =>
    Logger.warn(`Failed to show action error message: ${cause instanceof Error ? cause.message : String(cause)}`);
  if (asksForNewPage(error, isPressed)) return;
  try {
    const lang = pageLocale();
    const ready = Translator.ready(lang, actionErrorTextKey(error));
    if (!ready) return show(actionErrorMessageOf(error));
    //? A toast is shown once, so an error of a module whose texts the route did not load waits for them.
    void ready.then(() => show(actionErrorMessageOf(error))).catch(warn);
  } catch (cause) {
    warn(cause);
  }
};
