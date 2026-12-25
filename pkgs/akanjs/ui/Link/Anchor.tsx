"use client";
import { getEnv } from "akanjs/base";
import {
  cn,
  csrLocation,
  getPathInfo,
  Href,
  isMcpView,
  isNativeShell,
  openExternalUrl,
  router,
  ShellState,
  usePage,
  usePathCtx,
} from "akanjs/client";
import { Logger } from "akanjs/common";
import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { CsrRuntimeParams } from "../../client/csrRuntimeParams";
import { PendingNavigation } from "../../client/pendingNavigation";
import { VisitorMove } from "../../client/visitorMove";
import { isActiveHref, useCurrentPathname } from "./activePath";
import { InnerControl } from "./innerControl";
import { type LinkPrefetch, usePrefetchIntent } from "./prefetchIntent";

export type CommonLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  /** Omitted, or with `disabled`, Link renders a plain div around the same children. */
  href?: string | null;
  disabled?: boolean;
  scrollToTop?: boolean;
  /** Replaces the current history entry instead of pushing a new one. */
  replace?: boolean;
  /** Applied while the current page is `href` or below it, or exactly `href` with `activeExact`; basePath-aware. */
  activeClassName?: string;
  activeExact?: boolean;
  /** More paths under which the link counts as active, as a tab does for its detail pages. */
  activeMatch?: string[];
  /** Applied, with `data-pending`, while a page this link would be active on loads; never for one already held. */
  pendingClassName?: string;
  /** `"hover"` (the default, or `true`) loads the page on hover or keyboard focus, `"viewport"` also once it shows. */
  prefetch?: LinkPrefetch;
};
type AnchorProps = Omit<CommonLinkProps, "href" | "disabled"> & { href: string };

const isForAnotherTab = (event: MouseEvent) =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

const usePendingLink = ({ href, ...active }: Omit<Parameters<typeof isActiveHref>[0], "pathname">) =>
  PendingNavigation.use(
    (pendingHref) =>
      !!pendingHref &&
      !Href.isExternal(href) &&
      !href.startsWith("#") &&
      isActiveHref({ pathname: new URL(pendingHref).pathname, href, ...active }),
  );

export const CsrLink = ({
  className,
  children,
  href,
  replace,
  activeClassName,
  scrollToTop,
  activeExact,
  activeMatch,
  pendingClassName,
  prefetch = "hover",
  ...props
}: AnchorProps) => {
  const { prefix } = usePathCtx();
  const pathname = ShellState.use("pathname");
  const { lang } = usePage();
  const prefetchIntent = usePrefetchIntent(href, prefetch, props);
  const { hash, href: path } = getPathInfo(href, lang, prefix ?? "");
  const [isExternal, isFragment] = [Href.isExternal(href), href.startsWith("#")];
  //? The document of a CSR app has a `<base>`, against which a fragment alone would name the app's first page.
  const address = CsrRuntimeParams.carry(isFragment ? `${pathname}${href}` : path);
  //? A shell and an MCP host's view have no other tab. There a web view would lift or preview a real link on a long
  //? press, and WebKit's stops at one on Tab only where a person set it to.
  const hasTabs = !isNativeShell() && !isMcpView();
  const active =
    !!activeClassName &&
    isActiveHref({ pathname, href, lang, prefix: prefix ?? "", exact: activeExact, match: activeMatch });
  const pending = usePendingLink({ href, lang, prefix: prefix ?? "", exact: activeExact, match: activeMatch });
  return (
    <a
      className={cn("cursor-pointer", className, active && activeClassName, pending && pendingClassName)}
      data-pending={pending ? "" : undefined}
      data-href={isExternal || isFragment ? href : path}
      draggable={false}
      {...(hasTabs ? { href: isExternal ? href : csrLocation.shown(address) } : { role: "link", tabIndex: 0 })}
      {...props}
      {...prefetchIntent}
      onKeyDown={(event) => {
        props.onKeyDown?.(event);
        if (hasTabs || event.defaultPrevented || event.key !== "Enter" || event.target !== event.currentTarget) return;
        event.currentTarget.click();
      }}
      onClickCapture={(event) => {
        props.onClickCapture?.(event);
        if (hasTabs) InnerControl.watch(event);
      }}
      onClick={(event) => {
        InnerControl.letGo(event);
        props.onClick?.(event);
        if (event.defaultPrevented || (hasTabs && isForAnotherTab(event))) return;
        event.preventDefault();
        const url = isFragment ? `${csrLocation.pathname}#${hash}` : href;
        if (isExternal) {
          const target = Href.toExternalUrl(href, document.baseURI);
          void openExternalUrl(target).catch((error: unknown) => {
            if (!(error instanceof Error && "code" in error && error.code === "NOT_ALLOWED"))
              window.open(target, "_blank", "noopener,noreferrer");
          });
        } else VisitorMove.make(() => router[replace ? "replace" : "push"](url, { scrollToTop }));
      }}
    >
      {children}
    </a>
  );
};

export const SsrLink = ({
  className,
  children,
  href,
  scrollToTop,
  replace,
  activeClassName,
  activeExact,
  activeMatch,
  pendingClassName,
  prefetch = "hover",
  ...props
}: AnchorProps) => {
  const prefix = usePathCtx().prefix ?? "";
  const { lang } = usePage();
  const pathname = useCurrentPathname();
  const prefetchIntent = usePrefetchIntent(href, prefetch, props);
  const currentPath = getPathInfo(pathname, lang, prefix).path;
  const isExternal = Href.isExternal(href);
  const pending = usePendingLink({ href, lang, prefix, exact: activeExact, match: activeMatch });
  const internalPathInfo = getPathInfo(href, lang, prefix);
  const requestHref = getEnv().operationMode === "local" ? internalPathInfo.href : getPathInfo(href, lang, "").href;
  const path = internalPathInfo.path;
  if (href.startsWith("#"))
    return (
      <a className={cn(className, currentPath === path && activeClassName)} href={href} {...props}>
        {children}
      </a>
    );
  return (
    <a
      className={cn(
        className,
        !!activeClassName &&
          isActiveHref({ pathname, href, lang, prefix, exact: activeExact, match: activeMatch }) &&
          activeClassName,
        pending && pendingClassName,
      )}
      href={isExternal ? href : requestHref}
      data-pending={pending ? "" : undefined}
      {...props}
      {...prefetchIntent}
      onClick={(event) => {
        props.onClick?.(event);
        if (event.defaultPrevented) return;
        if (isForAnotherTab(event)) return;
        if (isExternal) return;
        const rscNavigationReady = typeof globalThis.__AKAN_RSC_NAVIGATE__ === "function";
        if (!router.isInitialized || !rscNavigationReady) return;
        event.preventDefault();
        try {
          if (replace) router.replace(href, { scrollToTop });
          else router.push(href, { scrollToTop });
        } catch (error) {
          Logger.warn(`SSR link navigation failed, falling back to document navigation: ${String(error)}`);
          if (replace) window.location.replace(requestHref);
          else window.location.assign(requestHref);
        }
      }}
    >
      {children}
    </a>
  );
};
