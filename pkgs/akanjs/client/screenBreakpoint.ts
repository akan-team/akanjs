import { getEnv } from "akanjs/base";
import { cookieJar, headers } from "akanjs/fetch";
import { breakpointQuery, type InsetBreakpoint, insetBreakpoints, type TailwindBreakpoint } from "./frameConfig";
import { type RouteArgInfo, routeArgsMarker } from "./route/routeArgs";
import type { RefreshOptions } from "./rscNavigation";

type RedrawScope = NonNullable<RefreshOptions["scope"]>;

//* Which of Tailwind's breakpoints the screen is at, for a route that draws another tree per width (`.breakpoint()`)
//* where a variant would only hide one. A browser asks its own media queries. A server render cannot: it reads the
//* name the browser left in a cookie when a route drawn by width was last on screen, and before any was, takes a
//* phone for a mobile user agent and a laptop for any other. `BreakpointWatch` has a wrong guess drawn again.
/** @internal */
export class ScreenBreakpoint {
  static readonly cookie = "akan-breakpoint";
  static readonly names: readonly InsetBreakpoint[] = ["base", ...insetBreakpoints.map(([name]) => name)];
  static readonly #mobileAgent = /Mobi|Android|iPhone|iPod/i;
  static #queued: RedrawScope | null = null;

  static current(): InsetBreakpoint {
    if (getEnv().side !== "server") return ScreenBreakpoint.#ofWindow();
    const stored = cookieJar().read(ScreenBreakpoint.cookie).value;
    const known = ScreenBreakpoint.names.find((name) => name === stored);
    if (known) return known;
    const sent = headers();
    const isMobile =
      sent.get("sec-ch-ua-mobile") === "?1" || ScreenBreakpoint.#mobileAgent.test(sent.get("user-agent") ?? "");
    return isMobile ? "base" : "xl";
  }

  /** Whether Tailwind's `<name>:` variant applies. */
  static matches(name: TailwindBreakpoint): boolean {
    return ScreenBreakpoint.names.indexOf(ScreenBreakpoint.current()) >= ScreenBreakpoint.names.indexOf(name);
  }

  /**
   * Whether each breakpoint a route's render declared applies right now, `null` for a render that declared none: what
   * a `BreakpointWatch` beside the route's output is handed, by whoever composes the route.
   */
  static drawnOf(render: unknown): Partial<Record<TailwindBreakpoint, boolean>> | null {
    const declared = (render as { [routeArgsMarker]?: Pick<RouteArgInfo, "kind" | "name">[] } | null)?.[
      routeArgsMarker
    ];
    const names = (declared ?? []).filter(({ kind }) => kind === "breakpoint").map(({ name }) => name);
    if (!names.length) return null;
    return Object.fromEntries(names.map((name) => [name, ScreenBreakpoint.matches(name as TailwindBreakpoint)]));
  }

  //? A layout and the page under it can both find in one turn that they were drawn for another width: one refresh
  //? goes out, over the layouts when a layout asked.
  static redraw(scope: RedrawScope, refresh: (options: RefreshOptions) => void) {
    const queued = ScreenBreakpoint.#queued;
    ScreenBreakpoint.#queued = queued === "all" ? "all" : scope;
    if (queued) return;
    queueMicrotask(() => {
      const taken = ScreenBreakpoint.#queued ?? "all";
      ScreenBreakpoint.#queued = null;
      refresh({ scope: taken });
    });
  }

  static #ofWindow(): InsetBreakpoint {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "base";
    return insetBreakpoints.findLast(([name]) => window.matchMedia(breakpointQuery(name)).matches)?.[0] ?? "base";
  }
}
