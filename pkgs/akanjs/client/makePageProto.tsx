import { getEnv } from "akanjs/base";
import {
  Err,
  type ErrConstructor,
  type ErrPayload,
  type ErrRestoreOption,
  parseAkanI18nEnv,
  RequestLocale,
} from "akanjs/common";
import { untrackedHeaders, untrackedRequest } from "akanjs/fetch";
import * as React from "react";
import { type Context, type ReactNode, use } from "react";
import { csrLocation } from "./csrLocation";
import type { PathContextType } from "./csrTypes";
import { sharedContextKey } from "./sharedContextKey";
import { Translator } from "./translator";

type TransMessage<Locale extends Record<string, unknown>> = {
  [K in keyof Locale]-?: `${K & string}${Locale[K] extends Record<string, unknown> ? `.${keyof Locale[K] extends string ? keyof Locale[K] : never}` : ""}`;
}[keyof Locale];

export type { ErrPayload } from "akanjs/common";

/** @deprecated `Err` from `akanjs/common`, the class `makePageProto`'s `Err` is. */
export interface PageErrInstance extends Error {
  readonly error: string;
  readonly statusCode: number;
  readonly code?: string;
  readonly details?: unknown;
  readonly data?: Record<string, unknown>;
  readonly path?: string;
  readonly timestamp?: string;
  toJSON(): ErrPayload & { statusCode: number };
}

/** @deprecated `ErrConstructor` from `akanjs/common`, the type `makePageProto` returns its `Err` as. */
export interface PageErrConstructor<ErrorKey extends string> {
  new (key: ErrorKey, data?: Record<string, unknown>, option?: ErrRestoreOption): PageErrInstance;
  prototype: PageErrInstance;
  fromJSON(payload: ErrPayload): PageErrInstance;
  is<Key extends ErrorKey>(error: unknown, ...keys: Key[]): error is PageErrInstance & { readonly error: Key };
  BadRequest: PageErrConstructor<ErrorKey>;
  Unauthorized: PageErrConstructor<ErrorKey>;
  Forbidden: PageErrConstructor<ErrorKey>;
  NotFound: PageErrConstructor<ErrorKey>;
  Conflict: PageErrConstructor<ErrorKey>;
}

const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeRichParams = (param: { [key: string]: string | number } | undefined) =>
  Object.fromEntries(
    Object.entries(param ?? {}).map(([key, value]) => [
      key,
      String(value).replace(/[&<>"']/g, (char) => htmlEntities[char] ?? char),
    ]),
  );

const reactInternals = (
  React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown } }
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

//? A frame draws a page before the router moves to it and keeps it under the next one, so a component of that page
//? reads its own entry's path, not the URL. React holds a context only while it renders (its dispatcher is set), so a
//? handler or a route body past its first await still reads the URL; `use`, unlike `useContext`, may run conditionally.
const entryPathname = (): string | undefined => {
  const held = globalThis as unknown as { [slot: symbol]: Context<never> | undefined };
  const scope = held[sharedContextKey("frameScope")] as Context<"page" | "kept"> | undefined;
  if (!reactInternals?.H) return undefined;
  try {
    const name = scope && use(scope) === "kept" ? "keptPath" : "path";
    const context = held[sharedContextKey(name)] as Context<PathContextType> | undefined;
    if (!context) return undefined;
    const { location, followsRouter } = use(context);
    return followsRouter ? undefined : location?.pathname;
  } catch {
    return undefined;
  }
};

const shownPageInfo = (activeLocale: string | undefined) => {
  const { defaultLocale, locales } = parseAkanI18nEnv();
  const pathname = Translator.getRenderPath() ?? entryPathname() ?? csrLocation.pathname;
  const [, firstSegment = "", ...rest] = pathname.split("/");
  const hasLocalePrefix = (locales as readonly string[]).includes(firstSegment);
  // The server-resolved locale first, so client lookups match SSR when the first URL segment is not the locale.
  const locale = activeLocale ?? (hasLocalePrefix ? firstSegment : defaultLocale);
  return { locale, path: hasLocalePrefix ? `/${rest.join("/")}` : pathname };
};

const getPageInfo = (): { locale: string; path: string } => {
  const { defaultLocale, locales } = parseAkanI18nEnv();
  const activeLocale = Translator.getActiveLocale();
  const activePath = Translator.getActivePath();
  if (activePath) return { locale: activeLocale ?? defaultLocale, path: activePath };
  if (getEnv().side !== "server") return shownPageInfo(activeLocale);
  const h = untrackedHeaders();
  const req = untrackedRequest();
  return RequestLocale.resolve(
    {
      localeHeader: h.get("x-locale"),
      pathHeader: h.get("x-path"),
      pathname: req ? new URL(req.url).pathname : undefined,
    },
    { defaultLocale, locales },
  );
};

//? Not `getActiveLocale()` alone, which only a server-rendered page sets; nor `getEnv()`, which throws on a screen for errors.
export const pageLocale = () => {
  const activeLocale = Translator.getActiveLocale();
  if (typeof window === "undefined") return activeLocale ?? parseAkanI18nEnv().defaultLocale;
  return shownPageInfo(activeLocale).locale;
};

export interface TransMessageOption {
  key?: string;
  duration?: number;
  data?: Record<string, unknown>;
}

const msg = {
  info: () => null,
  success: () => null,
  error: () => null,
  warning: () => null,
  loading: () => null,
} as {
  info: (key: TransMessage<Record<string, unknown>>, option?: TransMessageOption) => void;
  success: (key: TransMessage<Record<string, unknown>>, option?: TransMessageOption) => void;
  error: (key: TransMessage<Record<string, unknown>>, option?: TransMessageOption) => void;
  warning: (key: TransMessage<Record<string, unknown>>, option?: TransMessageOption) => void;
  loading: (key: TransMessage<Record<string, unknown>>, option?: TransMessageOption) => void;
};

export const makePageProto = <
  Dict extends { __Dict_Key__: string; __Error_Key__: string },
  DictKey extends Dict["__Dict_Key__"] = Dict["__Dict_Key__"],
  ErrorKey extends Dict["__Error_Key__"] = Dict["__Error_Key__"],
>(dictionary: {
  [key: string]: { [key: string]: Record<string, unknown> };
}) => {
  const translator = new Translator(dictionary);
  const PageErr: ErrConstructor<ErrorKey> = Err;
  return {
    Err: PageErr,
    msg: msg as {
      info: (key: DictKey, option?: TransMessageOption) => void;
      success: (key: DictKey, option?: TransMessageOption) => void;
      error: (key: DictKey | ErrorKey, option?: TransMessageOption) => void;
      warning: (key: DictKey, option?: TransMessageOption) => void;
      loading: (key: DictKey, option?: TransMessageOption) => void;
    },
    usePage: () => {
      const { locale, path } = getPageInfo();
      const lang = locale;
      const l = (key: DictKey, param?: { [key: string]: string | number }) => translator.translate(lang, key, param);
      l._ = (key: string, param?: { [key: string]: string | number }) => translator.translate(lang, key, param);
      l.rich = (key: DictKey, param?: { [key: string]: string | number }) =>
        (
          <span
            // biome-ignore lint/security/noDangerouslySetInnerHtml: the markup is the app's own dictionary text; every param value is HTML-escaped before it is interpolated
            dangerouslySetInnerHTML={{
              __html: translator.translate(lang, key, {
                ...escapeRichParams(param),
                br: `<br />`,
              }),
            }}
          />
        ) as ReactNode;
      // Written per call site, so a later-configured locale is absent: try the asked-for locale, then the default.
      l.trans = <Returns extends ReactNode>(
        translation: Record<"en" | "ko" | (string & {}), Returns>,
      ): Returns extends string ? string : Returns => {
        const written = translation[lang as "en" | "ko" | (string & {})];
        if (written !== undefined) return written as Returns extends string ? string : Returns;
        const fallback = translation[parseAkanI18nEnv().defaultLocale] ?? Object.values(translation).at(0);
        return (fallback ?? "") as Returns extends string ? string : Returns;
      };
      return { path, l, lang };
    },
  };
};
