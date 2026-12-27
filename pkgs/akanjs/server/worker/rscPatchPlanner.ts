import type { PageState, PathRoute, RouteRender } from "akanjs/client";
import { type Logger, parseSearchParams } from "akanjs/common";
import type { ReactNode } from "react";
import { valuesByBreakpoint } from "../../client/frameConfig";
import { RouteHead } from "../../client/route/RouteHead";
import { isClosingTransition } from "../../client/transitionTypes";
import {
  AKAN_RSC_HEAD_SNAPSHOT_MAX_HEADER_BYTES,
  type AkanHeadSnapshotV1,
  type AkanRouterStateV1,
  type AkanRscPatchDecision,
  createAkanRouterState,
  readAkanRouterStateRequest,
  resolveAkanRscPartialDecision,
  resolveAkanRscPatchDecision,
} from "../shared/routeState";
import { akanHeadSnapshotKey, createAkanLocaleAlternateHeadSnapshot, mergeAkanHeadSnapshots } from "./head";
import { HeadCode } from "./headCode";
import { RouteElementComposer } from "./routeElementComposer";
import { RouteTreeBuilder } from "./routeTreeBuilder";
import { resolveAkanRscHeadSafePatchDecision } from "./rscWorkerCache";

type RouteHeadLayers = Awaited<ReturnType<typeof RouteElementComposer.resolveHeadLayers>>;
type RouteMatch = { pathRoute: PathRoute; params: Record<string, string> };
type SearchParams = Record<string, string | string[]>;
type RouteRead = { params: Record<string, string>; searchParams: SearchParams };
type FrameChange = "params-changed" | "search-changed" | "layouts-changed" | "page-state-changed" | "frame-unknown";

export interface RouteHeadSnapshots {
  layouts: AkanHeadSnapshotV1;
  layoutsKey: string;
  layoutsCode?: ReactNode;
  page: AkanHeadSnapshotV1;
  pageCode?: ReactNode;
}

export interface ResolvedRouteHead {
  layers: RouteHeadLayers;
  snapshots?: RouteHeadSnapshots;
}

export interface RscPatchPlan {
  targetRouterState: AkanRouterStateV1 | null;
  currentRouterState: ReturnType<typeof readAkanRouterStateRequest>;
  decision: AkanRscPatchDecision;
  /** Resolved once the route's guards admitted a head-safe patch; the render reuses it rather than run it again. */
  admittedHead?: ResolvedRouteHead;
}

interface RscPatchPlannerProps {
  logger: Logger;
  routes: () => PathRoute[];
  buildId: () => number;
  basePathOf: (url: URL) => string | null;
  localeAlternatesOf: (url: URL) => Record<string, string>;
  defaultHead: () => ReactNode;
}

export class RscPatchPlanner {
  readonly #props: RscPatchPlannerProps;
  readonly #headTooLargeRoutes = new Set<string>();

  constructor(props: RscPatchPlannerProps) {
    this.#props = props;
  }

  //? The key rides on the router state the client commits with the page, so the next request names the head that
  //? commit renders, never one still on screen from the page before it.
  static routeStateWith(state: AkanRouterStateV1 | null, headKey: string | undefined): AkanRouterStateV1 | null {
    return state && headKey ? { ...state, headKey } : state;
  }

  async plan({
    request,
    url,
    match,
    searchParams,
    admitted = false,
  }: {
    request: Request;
    url: URL;
    match: RouteMatch | null;
    searchParams: SearchParams;
    admitted?: boolean;
  }): Promise<RscPatchPlan> {
    const currentRouterState = readAkanRouterStateRequest(request.headers);
    if (!match) {
      const decision = { status: "full" as const, reason: "missing-route", commonPrefixLength: 0 };
      return { targetRouterState: null, currentRouterState, decision };
    }
    const targetRouterState = createAkanRouterState({
      pathRoute: match.pathRoute,
      href: url.href,
      buildId: this.#props.buildId(),
    });
    const partialDecision = resolveAkanRscPartialDecision({
      currentState: currentRouterState.state,
      currentRoute: currentRouterState.currentRoute,
      targetState: targetRouterState,
    });
    const patchDecision = resolveAkanRscPatchDecision({
      currentState: currentRouterState.state,
      targetState: targetRouterState,
      partialDecision,
    });
    const { decision, admittedHead } = await this.#headSafe(
      url,
      match,
      searchParams,
      currentRouterState.state,
      patchDecision,
      admitted,
    );
    return { targetRouterState, currentRouterState, decision, admittedHead };
  }

  async resolveHead(
    url: URL,
    pathRoute: PathRoute,
    params: Record<string, string>,
    searchParams: SearchParams,
  ): Promise<ResolvedRouteHead> {
    const layers = await RouteElementComposer.resolveHeadLayers({ pathRoute, params, searchParams });
    return { layers, snapshots: this.#snapshotsOf(url, layers) };
  }

  // Runs the head only when a patch hinges on it, so a cached replay skips it along with its notFound()/redirect().
  async #headSafe(
    url: URL,
    match: RouteMatch,
    searchParams: SearchParams,
    current: AkanRouterStateV1 | null,
    patchDecision: AkanRscPatchDecision,
    admitted: boolean,
  ): Promise<{ decision: AkanRscPatchDecision; admittedHead?: ResolvedRouteHead }> {
    if (patchDecision.status !== "patch" || !patchDecision.patch) return { decision: patchDecision };
    const pageConfig = await match.pathRoute.renderPage.getPageConfig?.();
    const routeHeadKey = current?.headKey;
    const routeHeadMounted = routeHeadKey !== undefined;
    const frameChange =
      pageConfig?.rscPatchHeadSafe === true && routeHeadMounted
        ? await this.#frameChangeOf(url, match, searchParams, current, patchDecision.patch.patchStartIndex)
        : undefined;
    let admittedHead: ResolvedRouteHead | undefined;
    if (pageConfig?.rscPatchHeadSafe === true && routeHeadMounted && !frameChange) {
      //? Security: a head-safe patch reads the page's head before its suffix renders, so the route's guards run
      //? first (a refusal there keeps only the layouts above it), and the suffix does not run them again.
      if (!admitted)
        await RouteElementComposer.admit({ pathRoute: match.pathRoute, params: match.params, searchParams });
      admittedHead = await this.resolveHead(url, match.pathRoute, match.params, searchParams);
    }
    const snapshots = admittedHead?.snapshots;
    const decision = resolveAkanRscHeadSafePatchDecision({
      patchDecision,
      pageConfig,
      routeHeadMounted,
      frameChange,
      //? A patch brings the page's head in a header, which has no place for a script or a style of its own.
      headSnapshot: snapshots?.pageCode ? undefined : snapshots?.page,
      layoutsHeadChanged: !!snapshots && snapshots.layoutsKey !== routeHeadKey,
    });
    if (decision.reason === "head-too-large") this.#warnHeadTooLarge(url, match.pathRoute.path);
    return { decision, admittedHead };
  }

  #warnHeadTooLarge(url: URL, routePath: string) {
    if (this.#headTooLargeRoutes.has(routePath)) return;
    this.#headTooLargeRoutes.add(routePath);
    const alternates = Object.keys(this.#props.localeAlternatesOf(url)).length;
    this.#props.logger.warn(
      `[rsc] ${routePath} renders whole on sibling navigations: its page head and ${alternates} locale alternate links are over the ${AKAN_RSC_HEAD_SNAPSHOT_MAX_HEADER_BYTES}-byte patch header limit`,
    );
  }

  //? Taken from any head of plain title, meta, link, script and style, so every page it renders can be the one a patch leaves from, not only the opted-in pages a patch lands on. The layouts' part stays on the client
  //? under the layouts a patch keeps, so a patch's header carries only the page's part and its locale alternates.
  #snapshotsOf(url: URL, { head, layouts, page }: RouteHeadLayers): RouteHeadSnapshots | undefined {
    const above = HeadCode.split(RouteHead.mergePage(layouts, undefined));
    const own = HeadCode.split(page);
    if (!above || !own) return undefined;
    const defaults = RouteHead.lacksTitle(head) ? RouteHead.snapshotOf(this.#props.defaultHead()) : undefined;
    const alternates = RouteHead.namesAlternates(page)
      ? undefined
      : createAkanLocaleAlternateHeadSnapshot(this.#props.localeAlternatesOf(url));
    return {
      layouts: above.snapshot,
      layoutsKey: akanHeadSnapshotKey(above.snapshot, above.code?.compared),
      layoutsCode: above.code?.node,
      page: mergeAkanHeadSnapshots(defaults, own.snapshot, alternates) ?? own.snapshot,
      pageCode: own.code?.node,
    };
  }

  //? A patch keeps every layout above it as the page left from rendered it, and the SSR wrapper with them: the same
  //? layouts, the params and query they read and the frame settings must hold for the target, or the kept layouts are
  //? the old page's.
  async #frameChangeOf(
    url: URL,
    match: RouteMatch,
    searchParams: SearchParams,
    current: AkanRouterStateV1 | null,
    patchStartIndex: number,
  ): Promise<FrameChange | undefined> {
    const currentUrl = current && URL.canParse(current.href) ? new URL(current.href) : null;
    const currentMatch = currentUrl ? RouteTreeBuilder.match(currentUrl.pathname, this.#props.routes()) : null;
    if (!currentUrl || !currentMatch) return "frame-unknown";
    const keptLayouts = (route: PathRoute) =>
      [...route.renderRootLayouts, ...route.renderLayouts].slice(0, patchStartIndex);
    const [fromLayouts, toLayouts] = [keptLayouts(currentMatch.pathRoute), keptLayouts(match.pathRoute)];
    const sameLayouts =
      fromLayouts.length === toLayouts.length && fromLayouts.every((layout, index) => layout === toLayouts[index]);
    if (currentMatch.params.lang !== match.params.lang) return "params-changed";
    if (!sameLayouts) return "layouts-changed";
    try {
      const readChange = await RscPatchPlanner.#readChangeOf(
        toLayouts,
        { params: currentMatch.params, searchParams: parseSearchParams(currentUrl.search) },
        { params: match.params, searchParams },
      );
      if (readChange) return readChange;
      const basePath = this.#props.basePathOf(url);
      const [from, to] = await Promise.all([
        RouteElementComposer.resolveSsrFramePathRoute({ pathRoute: currentMatch.pathRoute, basePath }),
        RouteElementComposer.resolveSsrFramePathRoute({ pathRoute: match.pathRoute, basePath }),
      ]);
      return JSON.stringify(RscPatchPlanner.#keptFrameOf(from.pageState)) ===
        JSON.stringify(RscPatchPlanner.#keptFrameOf(to.pageState))
        ? undefined
        : "page-state-changed";
    } catch (error) {
      this.#props.logger.warn(
        `[rsc] frame of ${current?.routeId ?? "?"} did not resolve, so the patch renders whole: ${error}`,
      );
      return "frame-unknown";
    }
  }

  //? A layout receives only the args it declares, so a param or a query value it does not name may differ under it.
  static async #readChangeOf(
    layouts: RouteRender[],
    from: RouteRead,
    to: RouteRead,
  ): Promise<"params-changed" | "search-changed" | undefined> {
    const reads = await Promise.all(
      layouts.map(async (layout) => ({
        params: (await layout.getParamNames?.()) ?? [],
        search: (await layout.getSearchNames?.()) ?? [],
      })),
    );
    if (reads.some(({ params }) => params.some((name) => from.params[name] !== to.params[name])))
      return "params-changed";
    const moved = (name: string) => JSON.stringify(from.searchParams[name]) !== JSON.stringify(to.searchParams[name]);
    return reads.some(({ search }) => search.some(moved)) ? "search-changed" : undefined;
  }

  //? `cache` and `ssr` steer how the target is served, and `gesture`, `navbarMotion` and `previousPageStays` a native
  //? app's screens. Of `transition` the SSR wrapper only hands on at which widths the navbar's back button is a cross.
  static #keptFrameOf({
    cache: _cache,
    ssr: _ssr,
    gesture: _gesture,
    navbarMotion: _navbarMotion,
    previousPageStays: _previousPageStays,
    transition,
    responsiveTransition,
    ...frame
  }: PageState) {
    const byWidth = valuesByBreakpoint(responsiveTransition ?? { base: transition });
    return { ...frame, closes: Object.values(byWidth).map((type) => isClosingTransition(type)) };
  }
}
