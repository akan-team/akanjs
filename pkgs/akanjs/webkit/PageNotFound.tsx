"use client";
import { router, Translator } from "akanjs/client";
import { pageLocale } from "../client/makePageProto";

interface PageNotFoundProps {
  pathname: string;
}
export const PageNotFound = ({ pathname }: PageNotFoundProps) => {
  const lang = pageLocale();
  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-5xl font-black text-primary">404</p>
      <p className="max-w-sm text-sm text-foreground/70">{Translator.translateByLocale(lang, "base.pageNotFound")}</p>
      <p className="max-w-sm font-mono text-xs break-all text-foreground/50">{pathname}</p>
      <button
        type="button"
        onClick={() => router.backOrFallback()}
        className="rounded-field bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
      >
        {Translator.translateByLocale(lang, "base.goBack")}
      </button>
    </div>
  );
};
