"use client";
import { Translator } from "akanjs/client";
import { pageLocale } from "../../client/makePageProto";
import { ReadRound } from "../../fetch/client/readRound";

interface LoadFailedProps {
  error: unknown;
  onRetry?: () => void;
  retryText?: "base.retry" | "base.refresh";
}
export const LoadFailed = ({ error, onRetry, retryText = "base.retry" }: LoadFailedProps) => {
  const lang = pageLocale();
  return (
    <div role="alert" className="flex w-full flex-col items-center justify-center gap-3 px-6 py-8 text-center text-sm">
      <p className="text-foreground/60">{Translator.translateByLocale(lang, "base.loadFailed")}</p>
      {process.env.NODE_ENV === "production" ? null : (
        <p className="max-w-md font-mono text-xs break-words text-foreground/60">
          {error instanceof Error ? error.message : String(error)}
        </p>
      )}
      {onRetry ? (
        <button
          type="button"
          onClick={ReadRound.anew(onRetry)}
          className="rounded-field border border-border px-3 py-1.5 text-xs font-medium text-foreground/70"
        >
          {Translator.translateByLocale(lang, retryText)}
        </button>
      ) : null}
    </div>
  );
};
