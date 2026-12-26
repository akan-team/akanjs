"use client";
import { Translator } from "akanjs/client";
import { useEffect, useReducer } from "react";
import { pageLocale } from "../client/makePageProto";
import { ReadRound } from "../fetch/client/readRound";

const errorKeyPattern = /^[a-zA-Z][A-Za-z0-9]*\.error\.[A-Za-z0-9_]+$/;

const errorKeyOf = (error: unknown) =>
  error instanceof Error && errorKeyPattern.test(error.message) ? error.message : null;

const messageOf = (error: unknown, lang: string) => {
  const key = errorKeyOf(error);
  if (!key || Translator.ready(lang, key)) return Translator.translateByLocale(lang, "base.pageLoadFailed");
  const { data } = error as { data?: Record<string, string | number> };
  return Translator.translateByLocale(lang, key, data);
};

interface RenderFailureProps {
  error: unknown;
  /**
   * Restarts an app whose package was upgraded under it, which alone brings the page. Handed in, since a web page draws
   * this notice too and carries nothing of a native app.
   */
  onRestart?: () => void;
  onRetry: () => void;
}
export const RenderFailure = ({ error, onRestart, onRetry }: RenderFailureProps) => {
  const lang = pageLocale();
  const errorKey = errorKeyOf(error);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (errorKey) void Translator.ready(lang, errorKey)?.then(redraw);
  }, [errorKey, lang]);
  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="max-w-sm text-sm text-foreground/70">
        {onRestart ? Translator.translateByLocale(lang, "base.appReplaced") : messageOf(error, lang)}
      </p>
      <button
        type="button"
        onClick={onRestart ?? ReadRound.anew(onRetry)}
        className="rounded-field bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
      >
        {Translator.translateByLocale(lang, onRestart ? "base.restartApp" : "base.retry")}
      </button>
    </div>
  );
};
