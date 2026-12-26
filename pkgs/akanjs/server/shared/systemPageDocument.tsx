import type { AkanI18nConfig } from "akanjs/common";
import { DEFAULT_AKAN_I18N, getBasePathFromPathname, LocalePath } from "akanjs/common";
import type { ReactNode } from "react";
import { systemPageText, type SystemPageTextKey } from "./systemPage.dictionary";

export type SystemPageKind = "not-found" | "error" | "unready";

export interface SystemPageOptions {
  kind: SystemPageKind;
  pathname: string;
  homeHref: string;
  lang?: string;
  /** The theme the reader chose, from its cookie. */
  theme?: string;
  stylesheetHref?: string | null;
  showDetails?: boolean;
  error?: unknown;
  /** Dev only: the HMR client, so a page that failed to render reloads once a later build fixes it. */
  script?: string;
  /** The response's script nonce, which `script` runs under: the HMR client imports modules itself. */
  scriptNonce?: string;
}

export interface SystemPageHomeHrefOptions {
  pathname: string;
  i18n?: AkanI18nConfig;
  basePaths?: Iterable<string>;
  headerBasePath?: string | null;
}

interface SystemPageCopy {
  status: number;
  eyebrow: SystemPageTextKey;
  title: SystemPageTextKey;
  description: SystemPageTextKey;
  home: SystemPageTextKey;
}

export const SYSTEM_PAGE_COPY: Record<SystemPageKind, SystemPageCopy> = {
  "not-found": {
    status: 404,
    eyebrow: "notFound",
    title: "notFoundTitle",
    description: "notFoundDesc",
    home: "notFoundHome",
  },
  error: {
    status: 500,
    eyebrow: "serverError",
    title: "serverErrorTitle",
    description: "serverErrorDesc",
    home: "serverErrorHome",
  },
  unready: {
    status: 503,
    eyebrow: "unready",
    title: "unreadyTitle",
    description: "unreadyDesc",
    home: "notFoundHome",
  },
};

//? Each color is the app's own token. The value beside it is for a page drawn without the app's stylesheet.
export const SYSTEM_PAGE_STYLE = `
:root { --akan-background: var(--background, #1a1a1a); --akan-foreground: var(--foreground, #ffffff); --akan-card: var(--card, #26282b); --akan-card-foreground: var(--card-foreground, #ffffff); --akan-muted: var(--muted, #1a1a1a); --akan-muted-foreground: var(--muted-foreground, #b8b9bb); --akan-border: var(--border, #3b3d40); --akan-primary: var(--primary, #ff493b); --akan-primary-foreground: var(--primary-foreground, #ffffff); --akan-secondary: var(--secondary, #2b2e33); --akan-secondary-foreground: var(--secondary-foreground, #ffffff); }
body { margin: 0; min-height: 100vh; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--akan-background); color: var(--akan-foreground); }
a { color: inherit; }
.akan-system-page { min-height: 100vh; display: grid; place-items: center; padding: 32px 18px; box-sizing: border-box; background: radial-gradient(circle at top left, color-mix(in oklab, var(--akan-primary) 12%, transparent), transparent 34%), var(--akan-background); }
.akan-system-card { box-sizing: border-box; width: min(720px, 100%); border: 1px solid var(--akan-border); border-radius: 32px; background: var(--akan-card); box-shadow: 0 24px 80px rgba(0, 0, 0, 0.18); padding: clamp(28px, 6vw, 56px); color: var(--akan-card-foreground); }
.akan-system-status { margin: 0 0 18px; font-weight: 800; font-size: clamp(4rem, 18vw, 8rem); line-height: 0.85; letter-spacing: -0.08em; color: var(--akan-primary); }
.akan-system-eyebrow { margin: 0 0 10px; color: var(--akan-muted-foreground); font-size: 0.78rem; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; }
.akan-system-title { margin: 0; max-width: 18ch; font-size: clamp(2rem, 7vw, 4rem); line-height: 1.05; letter-spacing: -0.045em; word-break: keep-all; text-wrap: balance; color: var(--akan-card-foreground); }
.akan-system-description { margin: 22px 0 0; max-width: 56ch; color: var(--akan-muted-foreground); font-size: 1.05rem; line-height: 1.75; word-break: keep-all; }
.akan-system-path { margin: 22px 0 0; overflow-wrap: anywhere; border: 1px solid var(--akan-border); border-radius: 16px; background: var(--akan-muted); padding: 12px 14px; color: var(--akan-muted-foreground); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 0.88rem; }
.akan-system-actions { margin-top: 30px; display: flex; flex-wrap: wrap; gap: 12px; }
.akan-system-action { display: inline-flex; min-height: 44px; align-items: center; justify-content: center; border: 1px solid var(--akan-primary); border-radius: 999px; background: var(--akan-primary); color: var(--akan-primary-foreground); padding: 0 18px; font-weight: 800; text-decoration: none; }
.akan-system-secondary { border: 1px solid var(--akan-border); background: var(--akan-secondary); color: var(--akan-secondary-foreground); }
.akan-system-details { margin-top: 28px; max-height: 260px; overflow: auto; border-radius: 18px; background: var(--akan-muted); border: 1px solid var(--akan-border); padding: 16px; color: var(--akan-muted-foreground); font-size: 0.82rem; line-height: 1.55; white-space: pre-wrap; }
`;

/** The card alone, styled by the app's own tokens: what a not-found raised after the layouts streamed renders in place. */
export const SystemPageMain = (
  options: Omit<SystemPageOptions, "theme" | "stylesheetHref" | "script" | "scriptNonce">,
) => {
  const copy = SYSTEM_PAGE_COPY[options.kind];
  const text = (key: SystemPageTextKey) => systemPageText(options.lang, key);
  const details = options.showDetails ? getSystemPageErrorDetails(options.error) : null;
  return (
    <main className="akan-system-page min-h-screen bg-background text-foreground">
      <section
        className="akan-system-card rounded-3xl border border-foreground/10 bg-foreground/4 p-8 shadow-2xl backdrop-blur-xl"
        aria-labelledby="akan-system-title"
      >
        <p className="akan-system-status text-primary">{copy.status}</p>
        <p className="akan-system-eyebrow text-primary">{text(copy.eyebrow)}</p>
        <h1 id="akan-system-title" className="akan-system-title font-black">
          {text(copy.title)}
        </h1>
        <p className="akan-system-description text-foreground/70">{text(copy.description)}</p>
        <p className="akan-system-path border border-foreground/10 bg-muted/50" aria-label={text("requestedPath")}>
          {options.pathname}
        </p>
        <div className="akan-system-actions">
          <a className="akan-system-action" href={options.homeHref}>
            {text(copy.home)}
          </a>
          <a className="akan-system-action akan-system-secondary" href={getSameOriginHref(options.pathname)}>
            {text("retry")}
          </a>
        </div>
        {details ? (
          <pre className="akan-system-details" aria-label={text("errorDetails")}>
            {details}
          </pre>
        ) : null}
      </section>
    </main>
  );
};

export function createSystemPageDocument(options: SystemPageOptions): ReactNode {
  const copy = SYSTEM_PAGE_COPY[options.kind];
  const title = `${copy.status} - ${systemPageText(options.lang, copy.eyebrow)}`;

  return (
    //? The HTML stream adds the app theme's data-theme to <html>, which this tree, hydrated as an RSC 404, never names.
    <html
      lang={options.lang ?? DEFAULT_AKAN_I18N.defaultLocale}
      data-theme={options.theme === "css" || options.theme === "system" ? undefined : options.theme}
      suppressHydrationWarning
    >
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{title}</title>
        {options.stylesheetHref ? (
          <link rel="stylesheet" href={options.stylesheetHref} precedence="default" data-akan-css="active" />
        ) : null}
        <style data-akan-system-page>{SYSTEM_PAGE_STYLE}</style>
      </head>
      <body>
        <SystemPageMain {...options} />
        {options.script ? (
          // eslint-disable-next-line react/no-danger -- the dev HMR client, a constant the server owns
          <script nonce={options.scriptNonce} dangerouslySetInnerHTML={{ __html: options.script }} />
        ) : null}
      </body>
    </html>
  );
}

//? A browser reads a leading `//`, `/\` or `\\` as another host, and strips tabs and newlines before it does.
export const getSameOriginHref = (pathname: string): string => `/${pathname.replace(/^[\s/\\]+/, "")}`;

export function getSystemPageErrorDetails(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message;
  return String(error);
}

export function getPathnameLocale(pathname: string, i18n: AkanI18nConfig): string {
  const [segment] = pathname.split("/").filter(Boolean);
  return segment && i18n.locales.includes(segment) ? segment : i18n.defaultLocale;
}

export function getSystemPageHomeHref({
  pathname,
  i18n = DEFAULT_AKAN_I18N,
  basePaths = [],
  headerBasePath,
}: SystemPageHomeHrefOptions): string {
  const locale = getPathnameLocale(pathname, i18n);
  const basePath = getBasePathFromPathname(pathname, {
    basePaths,
    i18n,
    headerBasePath,
  });
  return LocalePath.join(locale, basePath ? `/${basePath}` : "/", i18n);
}

export interface SubRouteIndexOptions {
  locale: string;
  basePaths: string[];
  subRoutes?: Record<string, string[]>;
}

const SUB_ROUTE_INDEX_STYLE = `
:root { --akan-accent: #d1a23b; }
.akan-sub-route-list { margin: 26px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.akan-sub-route-link { display: grid; gap: 4px; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 18px; background: rgba(26, 26, 26, 0.72); padding: 16px 18px; text-decoration: none; }
.akan-sub-route-link:hover { border-color: var(--akan-primary); background: rgba(255, 73, 59, 0.08); }
.akan-sub-route-name { color: var(--akan-foreground); font-size: 1.1rem; font-weight: 800; letter-spacing: -0.02em; }
.akan-sub-route-path { color: rgba(255, 255, 255, 0.66); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 0.85rem; }
.akan-sub-route-hosts { color: var(--akan-accent); font-size: 0.76rem; letter-spacing: 0.06em; overflow-wrap: anywhere; }
`;

export const getSubRouteIndexHref = (locale: string, basePath: string): string => `/${locale}/${basePath}`;

export function createSubRouteIndexDocument({ locale, basePaths, subRoutes = {} }: SubRouteIndexOptions): ReactNode {
  return (
    <html lang={locale}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>Sub routes</title>
        <style data-akan-system-page>{`${SYSTEM_PAGE_STYLE}${SUB_ROUTE_INDEX_STYLE}`}</style>
      </head>
      <body>
        <main className="akan-system-page">
          <section className="akan-system-card" aria-labelledby="akan-sub-route-title">
            <p className="akan-system-eyebrow">Local dev</p>
            <h1 id="akan-sub-route-title" className="akan-system-title">
              Pick a sub route.
            </h1>
            <p className="akan-system-description">
              This app serves every route under a sub path, so the site root has no page of its own. Only local runs see
              this list; deployed hosts map straight onto one sub route.
            </p>
            <ul className="akan-sub-route-list">
              {basePaths.map((basePath) => {
                const hosts = subRoutes[basePath] ?? [];
                return (
                  <li key={basePath}>
                    <a className="akan-sub-route-link" href={getSubRouteIndexHref(locale, basePath)}>
                      <span className="akan-sub-route-name">{basePath}</span>
                      <span className="akan-sub-route-path">{getSubRouteIndexHref(locale, basePath)}</span>
                      {hosts.length ? <span className="akan-sub-route-hosts">{hosts.join(", ")}</span> : null}
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        </main>
      </body>
    </html>
  );
}
