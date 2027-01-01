"use client";
import {
  BreakpointWatch,
  debugFrame,
  type Location,
  router,
  type RouteRender,
  ScreenBreakpoint,
  Translator,
  usePathCtx,
} from "akanjs/client";
import { isThenable, isUnreachable, LineReturn, Logger } from "akanjs/common";
import {
  createContext,
  createElement,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { RedirectCircle } from "../client/redirectCircle";
import { errorStackOf } from "../common/errorStackOf";
import { isServerSwitched } from "../fetch/client/serverSwitched";
import { AheadRuns } from "./AheadRuns";
import { CsrDeparture } from "./CsrDeparture";
import { CsrFrameDump } from "./csrFrameDump";
import { CsrGuards } from "./CsrGuards";
import { CsrHead } from "./CsrHead";
import { CsrInstances } from "./CsrInstances";
import { CsrLinkOpening } from "./CsrLinkOpening";
import { CsrPageErrors } from "./CsrPageErrors";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrRefresh } from "./csrRefresh";
import { CsrServer } from "./CsrServer";
import { argsKeyOf, entryPathOf, placeKeyOf } from "./layerArgs";
import { isDrawing, LayerDrawing } from "./LayerDrawing";
import { RenderFailure } from "./RenderFailure";
import { RouteRun } from "./RouteRun";
import { staysDrawn } from "./staysDrawn";
import { useEmptiedInFront } from "./useEmptiedInFront";
import { useFetch } from "./useFetch";
import { useOnScreen } from "./useOnScreen";
import { usePageActivity } from "./usePageActivity";
import { usePlacedLayer } from "./usePlacedLayer";
import { useRunsAhead } from "./useRunsAhead";
import { useShownFailure } from "./useShownFailure";
import { useUnanswered } from "./useUnanswered";

//? An async render's output is kept between renders, so it is handed a stable outlet rather than the layer below:
//? an element baked into kept output would pin the params it was made with.
const layerChildContext = /* @__PURE__ */ createContext<ReactNode>(null);
const LayerOutlet = () => useContext(layerChildContext);
const layerOutlet = <LayerOutlet />;
//? A render reads params and search, never the output above it, so a fresh layer starts the async ones under it at once.
//? Scoped to the run that started them, so a layer mounted again later never takes a run from an earlier visit.
const prestartContext = /* @__PURE__ */ createContext<Map<number, RenderedRoute> | null>(null);
//? Settles once every layer above has: a refresh runs them beside each other, and a layout may yet send the visitor away.
const aboveContext = /* @__PURE__ */ createContext<() => Promise<void>>(async () => undefined);

export interface RenderedRoute {
  /** The stack entry it was started for, `undefined` for one started above every page. */
  entryId: string | undefined;
  render: RouteRender["render"];
  argsKey: string;
  /** Alike for two addresses it draws one thing for, whatever their query says. */
  placeKey: string;
  result: ReactNode | Promise<ReactNode>;
  record: ReturnType<typeof CsrFrameDump.track> | null;
  /** A redirect was issued while the render ran, or it failed as the visitor left, so what it drew is not the page. */
  redirected: boolean;
  /** It draws nothing because the visitor left the page as it ran: in front again, the page is asked again. */
  isEmptied: boolean;
  /** Settles with the run, or as it is passed over. */
  decided: Promise<void>;
  /** The location (entry and href) whose guards refused, so the layer drew nothing for it. */
  refusedAt: string | null;
  /** The guard key whose verdict let the layer draw. */
  admittedKey: string | null;
  /** What it drew, once it has. */
  drawn: ReactNode;
  /** Where it is drawn, which the layer that takes it over moves to itself. */
  seat: Pick<LayerRunInput, "isShown" | "isOnScreen" | "above">;
  /** Started before its layer, which has it now. A layout that keeps holds it on. */
  isTaken: boolean;
  /** Made ahead, and taken over by the page's instance on screen. */
  isHanded: boolean;
  /** The render rejected while its page stayed: what the layer draws instead, with a retry. */
  failure: { error: unknown } | null;
  /** What the run before it failed with, the line gone: the notice stays up while this one tries by itself. */
  retried: RenderedRoute["failure"];
  /** It draws again what the layer already shows. */
  isRedraw: boolean;
  /** It failed in a way that says nothing of the page, so a redraw leaves on screen what the layer shows. */
  leavesDrawn: boolean;
  /** It is on screen in place of a later run that failed. */
  wasKept: boolean;
  /** The account the run asked as, and the server it asked. */
  asker: string;
  drawing: LayerDrawing;
  isDrawn: boolean;
  /** Asked after the layer's last run was refused, so it draws nothing until its own answer arrives. */
  afterRefusal: boolean;
  /** Refused once its layer had left the location it asked for, or the screen: what it drew stays, and it runs again. */
  passedOver: boolean;
  refreshEpoch: number;
  /** What each breakpoint the render declared read as the run started; `null` for a render that declared none. */
  breakpoints: ReturnType<typeof ScreenBreakpoint.drawnOf>;
  /** The last run that drew the same, while this one is on its way. */
  standing: RenderedRoute | null;
  /** What its layer shows until it has drawn, which a layer it is handed to shows as well. */
  shown: RenderedRoute | null;
  /** Started ahead of its layer: its failure is logged only once a layer has taken it. */
  owned: boolean;
  onFailure: (() => void) | null;
  onPassedOver: (() => void) | null;
  prestartedBelow: Map<number, RenderedRoute> | null;
}

interface RenderLayerProps {
  renders: RouteRender[];
  index: number;
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
  leaf?: ReactNode;
  /** The layer this run of layers stops before, its `leaf` drawing the rest: the cut under a layout that keeps. */
  until?: number;
  /** Runs the layers for the page's instance on screen, which takes the runs over as it turns to their location. */
  isAhead?: boolean;
}
export const RenderLayer = /* @__PURE__ */ memo((props: RenderLayerProps) => {
  const { renders, index, params, searchParams } = props;
  const routeRender = renders[index];
  const inherited = useContext(prestartContext);
  const isAsyncRender = CsrPageReadiness.isAsync(routeRender);
  const renderedRef = useRef<RenderedRoute | null>(null);
  const { above, decided } = useDecided(renderedRef);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const line = useOwedRun(renderedRef, redraw);
  const activity = usePageActivity();
  const refresh = useSyncExternalStore(CsrRefresh.subscribe, CsrRefresh.current, CsrRefresh.current);
  //? The context's default is an empty object: bootCsr renders root layouts outside any page's wrapper.
  const location = (usePathCtx() as Partial<ReturnType<typeof usePathCtx>>).location;
  const path = location?.pathRoute.path ?? "the root";
  //? A pushed entry renders before the URL moves to it, so its route renders read its own path through usePage().
  const renderPath = entryPathOf(location?.pathname);
  //? A page's layers wait for its route guards; the root layouts, drawn once for every page, do not.
  const guarded = location && CsrGuards.declared(location) ? location : null;
  const guardKey = guarded ? CsrGuards.keyOf(guarded) : null;
  const locationId = location ? CsrRefresh.idOf(location) : null;
  const { returned, isShown, isOnScreen } = useOnScreen(activity, locationId);
  const { mayAsk, isVouchedFor } = askingOf(activity, guardKey);
  useEffect(() => (guardKey ? CsrGuards.hold(guardKey) : undefined), [guardKey]);
  //? A run that fails once its layer is gone draws nowhere, as when a sign-out leaves the page mid-read: not logged.
  useEffect(() => {
    if (renderedRef.current) renderedRef.current.owned = true;
    return () => {
      if (renderedRef.current) renderedRef.current.owned = false;
    };
  }, []);
  const { isHeld, isUndrawn } = useHeldPage(location?.entryId, activity);
  useBackgroundVerdict(
    { guarded, guardKey, activity, locationId, path, isShown, mayAsk },
    { renderedRef, line, redraw },
  );
  //? A sync layer draws only props its location's guards let in: new ones at once once they did, so typing into a
  //? URL-bound field never lags behind a check, and the ones it last drew while a new location is checked.
  const isSyncAdmitted = !isAsyncRender && !!guardKey && (isVouchedFor || CsrGuards.admitted(guardKey));
  const drawnPropsRef = useRef<DrawnProps | null>(null);
  if (isSyncAdmitted) drawnPropsRef.current = { props: { params, searchParams }, guardKey, entryId: location?.entryId };
  const mayRun = !isHeld && (mayAsk || !guarded || isVouchedFor);
  if (routeRender && mayRun && (isAsyncRender || (guarded && !isSyncAdmitted))) {
    const argsKey = isAsyncRender ? argsKeyOf(routeRender, params, searchParams) : (guardKey ?? "");
    const rendered = renderedRef.current;
    const asked: LayerRun = {
      ...{ argsKey, returned, locationId, guardKey, isAsyncRender, refresh },
      ...{ render: routeRender.render, isPage: routeRender.kind === "page" },
    };
    const ahead = runAheadOf(location?.entryId, index, rendered, asked);
    if (ahead || mustRerun(rendered, asked)) {
      const input: LayerRunInput = {
        ...{ routeRender, index, params, searchParams, argsKey, isAsyncRender, guardKey, locationId },
        ...{ guarded: isVouchedFor ? null : guarded, renderPath, path, refreshEpoch: refresh.epoch },
        ...{ isShown: () => isShown(locationId), isOnScreen, location: location ?? null, above },
        before: LayerDrawing.formersOf(rendered, inherited?.get(index), AheadRuns.at(location?.entryId, index)),
      };
      const next = ahead ? AheadRuns.handOver(ahead, input) : (takePrestart(inherited, input) ?? startRun(input, true));
      next.afterRefusal = !!rendered?.refusedAt;
      next.retried = rendered?.passedOver ? (rendered.failure ?? rendered.retried) : null;
      next.standing = isAsyncRender ? standingRunOf(rendered, next) : null;
      next.isRedraw = isAsyncRender ? !!next.standing : drawnPropsRef.current?.guardKey === guardKey;
      followRun(next, renderedRef, line, redraw);
      if (!rendered && !ahead) next.prestartedBelow = prestartBelow(renders, input, inherited);
      renderedRef.current = next;
    }
  }
  //? The notice stays up for a visitor who watched it, not for one who comes back to a page asked again meanwhile.
  if (returned && renderedRef.current) renderedRef.current.retried = null;
  useRunsAhead(props.isAhead ? location?.entryId : undefined, index, renderedRef);
  const children = layersUnder(props, renderedRef.current?.prestartedBelow ?? inherited, decided);
  const stays = !!location && CsrInstances.stays(location);
  const placeNow = () => placeKeyOf(routeRender, params, searchParams);
  const isOfPage = ({ entryId, placeKey }: RenderedRoute) => entryId === location?.entryId || placeKey === placeNow();
  const { value, fulfilled } = useDrawn(renderedRef.current, stays ? isOfPage : null);
  const placed = usePlacedLayer(routeRender && props.until === undefined ? location : undefined, placeNow);
  useDelivered(renderedRef.current?.record ?? null, fulfilled);
  const isSyncDrawn = !isAsyncRender && (!guarded || isSyncAdmitted);
  const failure = useShownFailure(
    renderedRef.current?.failure ?? (fulfilled ? null : renderedRef.current?.retried),
    activity,
    guarded,
  );
  const isRefused = isRefusedAt(renderedRef.current, locationId, fulfilled);
  const isOutdated = stays && drawnPropsRef.current?.entryId !== location.entryId;
  const drawn = isAsyncRender || isRefused || isOutdated ? null : drawnPropsRef.current?.props;
  //? Run again after a refusal, it waits for its own answer like any first run, so a page drawn ahead is not taken
  //? for drawn and switched in as a fallback.
  const isRefusedHere = !!locationId && renderedRef.current?.refusedAt === locationId;
  const isWaiting = !!routeRender && !isUndrawn && !isSyncDrawn && !failure && !isRefusedHere && !drawn;
  const isLoading = isWaiting && (!value || !isAsyncRender || isRefused);
  useLayerReadiness(location?.entryId, isLoading, !!failure);
  const { isUnanswered, askAgain } = useUnanswered(isLoading && activity === "current", path);
  const isEmptied = !!renderedRef.current?.isEmptied && (!renderedRef.current.refusedAt || isRefusedHere);
  useEmptiedInFront(isEmptied && (activity === "current" || activity === "pending"), location?.entryId, () => {
    if (renderedRef.current) renderedRef.current = { ...renderedRef.current, passedOver: true };
    redraw();
  });
  const undrawnId = props.until !== undefined && (isLoading || isEmptied || isUndrawn) ? location?.entryId : undefined;
  useEffect(() => (undrawnId ? CsrPageReadiness.holdUndrawn(undrawnId) : undefined), [undrawnId]);
  const isDrawnInFront = activity === "current" && routeRender?.kind === "page" && !isLoading && !isRefusedHere;
  useEffect(() => (isDrawnInFront ? RedirectCircle.drawn() : undefined), [isDrawnInFront, locationId]);
  useEffect(
    () => (isDrawnInFront && location ? CsrHead.follow(location, renderPath) : undefined),
    //? An async page is run again by a refresh, and its heads are asked with it, once its guards have let it in.
    [isDrawnInFront, locationId, isAsyncRender ? 0 : refresh.epoch, location?.pathRoute.renderPage],
  );
  if (!routeRender) return null;
  if (props.isAhead) return children;
  if (isUndrawn) return Translator.renderAt(renderPath, () => composeLoadingFallback(renders.slice(index), params));
  if (isSyncDrawn)
    return placed(createElement(routeRender.render as never, { children, params, searchParams } as never));
  if (failure || isUnanswered)
    return (
      <RenderFailure
        error={failure?.error}
        onRestart={failure?.onRestart}
        onRetry={() => {
          if (guarded && isUnanswered) CsrGuards.expire(guarded);
          line.hold();
          renderedRef.current = null;
          askAgain();
          redraw();
        }}
      />
    );
  if (drawn) return placed(createElement(routeRender.render as never, { children, ...drawn } as never));
  if (!value || !isAsyncRender || isRefused)
    return (
      <>
        {Translator.renderAt(renderPath, () => composeLoadingFallback(renders.slice(index), params))}
        {/* The mark a `Load.*` fallback draws too, which the in-page agent's navigate waits out. */}
        {isLoading ? <template data-akan-loading="" /> : null}
      </>
    );
  const breakpoints = renderedRef.current?.breakpoints;
  return placed(
    <layerChildContext.Provider value={children}>
      {value}
      {breakpoints ? (
        <BreakpointWatch drawn={breakpoints} scope={routeRender.kind === "page" ? "page" : "all"} />
      ) : null}
    </layerChildContext.Provider>,
  );
});

const useDelivered = (record: RenderedRoute["record"], fulfilled: boolean) => {
  if (record && fulfilled) record.delivered = true;
  useEffect(() => {
    if (!record) return;
    record.subscribed = true;
    return () => {
      record.subscribed = false;
    };
  }, [record]);
};

//? Only the page in front asks. React still renders a parked page, whose effects are stopped, and a page under the
//? current one (`prev`) is not the one the visitor is on: a guard run for either would move the router off it. The page
//? under draws on its guards' last verdict instead, when they let this same account in.
function askingOf(activity: ReturnType<typeof usePageActivity>, guardKey: string | null) {
  const mayAsk = activity !== "hidden" && activity !== "prev";
  return { mayAsk, isVouchedFor: activity === "prev" && !!guardKey && CsrGuards.wasAdmitted(guardKey) };
}

//? A cut's leaf draws the layers under it, so it takes the runs started for them as a layer here would.
function layersUnder(
  { renders, index, params, searchParams, leaf = null, until, isAhead }: RenderLayerProps,
  handedDown: Map<number, RenderedRoute> | null,
  decided: () => Promise<void>,
): ReactNode {
  const isLast = index >= (until ?? renders.length) - 1;
  if (isLast && until === undefined) return leaf;
  return (
    <aboveContext.Provider value={decided}>
      <prestartContext.Provider value={handedDown}>
        {isLast ? (
          leaf
        ) : (
          <RenderLayer
            renders={renders}
            index={index + 1}
            params={params}
            searchParams={searchParams}
            leaf={leaf}
            until={until}
            isAhead={isAhead}
          />
        )}
      </prestartContext.Provider>
    </aboveContext.Provider>
  );
}

interface LayerRunInput {
  routeRender: RouteRender;
  index: number;
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
  argsKey: string;
  isAsyncRender: boolean;
  guarded: Parameters<typeof CsrGuards.of>[0] | null;
  guardKey: string | null;
  locationId: string | null;
  renderPath: string | undefined;
  path: string;
  refreshEpoch: number;
  /** The stack entry the layer draws; the root layouts, drawn outside any, have none. */
  location: Location | null;
  /** Whether the layer still shows the location this run asked for, on screen or drawn ahead. */
  isShown: () => boolean;
  isOnScreen: () => boolean;
  above: () => Promise<void>;
  /** Of the run for somebody gone that this one comes in place of. */
  before?: LayerDrawing;
}

function startRun(input: LayerRunInput, owned: boolean): RenderedRoute {
  const { routeRender, index, params, searchParams, isAsyncRender, guarded, guardKey, locationId } = input;
  const seat = { isShown: input.isShown, isOnScreen: input.isOnScreen, above: input.above };
  const isOnScreen = () => seat.isOnScreen();
  const redirectsBefore = router.redirectCount();
  const drawing = new LayerDrawing(input.location, input.before);
  const layer = `${routeRender.kind ?? "layout"} ${index} of ${input.path}`;
  let refusedAt: string | null = null;
  let admittedKey: string | null = null;
  let hasLeft = false;
  //? Set by the render alone: a guard that broke has let nobody in, so it takes the page away.
  let hasBroken = false;
  let settleDecided = () => {};
  const decided = new Promise<void>((resolve) => {
    settleDecided = resolve;
  });
  void decided.then(() => drawing.end());
  //? Never settles, so the layer keeps what it last drew until it runs again for what it shows.
  const passOver = () => {
    run.passedOver = true;
    run.onPassedOver?.();
    settleDecided();
    return new Promise<ReactNode>(() => {});
  };
  const drawAsync = () =>
    drawing.run(() =>
      Translator.renderAt(
        input.renderPath,
        () => routeRender.render({ children: layerOutlet, params, searchParams } as never) ?? null,
      ),
    );
  const drawInStack = (location: Location) => {
    if (RedirectCircle.ends()) return Promise.reject(CsrGuards.circleAt(input.path));
    const layout = routeRender.kind === "page" ? undefined : routeRender.render;
    const departure = new CsrDeparture({ entryId, layout, isOnScreen });
    const drawn = departure.call(drawAsync);
    if (!layout && !departure.hasSentOn) CsrHead.ask(location, input.renderPath);
    if (!isThenable(drawn)) return drawn;
    //? A page that may have sent the visitor on and answered with nothing has nothing to draw where they stay: it is
    //? asked again.
    const endOf = async (hasDrawn: boolean) => {
      const end = await departure.end();
      return end === "here" && departure.mayHaveMoved && !hasDrawn ? "again" : end;
    };
    return (drawn as Promise<ReactNode>).then(
      async (node) => {
        //? A layout that keeps is the link's page's as well.
        if (!routeRender.keep) await CsrLinkOpening.backOn(entryId);
        if (!layout && isDrawing(node)) return node;
        const end = await endOf(isDrawing(node));
        if (end === "again") return await passOver();
        hasLeft = end === "left" && departure.hasSentOn;
        return hasLeft ? null : node;
      },
      async (error: unknown) => {
        if (!run.owned && isOnScreen()) throw error;
        await seat.above();
        const end = await endOf(false);
        hasBroken = end === "here" && !isServerSwitched(error);
        if (hasBroken) throw error;
        if (end !== "left") return await passOver();
        hasLeft = true;
        return null;
      },
    );
  };
  //? The router is drawn inside the root layout, so one that answers a refresh with nothing, having redirected, would
  //? take away the app the visitor is sent about in. What it last drew stays until it is asked again.
  const drawRoot = () => {
    const drawn = drawAsync();
    if (!isThenable(drawn)) return drawn;
    return (drawn as Promise<ReactNode>).then(
      (node) => {
        if (isDrawing(node) || !RouteRun.hasRedirectedSince(redirectsBefore)) return node;
        settleDecided();
        return new Promise<ReactNode>(() => {});
      },
      (error: unknown) => {
        if (isServerSwitched(error)) return passOver();
        hasBroken = true;
        throw error;
      },
    );
  };
  const entryId = input.location?.entryId;
  CsrServer.note(entryId);
  const askAgain = () => {
    if (hasLeft) return null;
    if (input.location) CsrGuards.expire(input.location);
    return passOver();
  };
  const draw = () => {
    if (CsrServer.isHeld(entryId, isOnScreen())) return passOver();
    CsrServer.note(entryId);
    if (!isAsyncRender) return true;
    return drawing.of(input.location ? drawInStack(input.location) : drawRoot(), askAgain);
  };
  const result = traceRender(
    guarded
      ? CsrGuards.of(guarded).then((admitted) => {
          if (admitted) {
            admittedKey = guardKey;
            return isAsyncRender && drawing.isPassedOnBy("guard") ? askAgain() : draw();
          }
          if (!seat.isShown()) return passOver();
          refusedAt = locationId;
          return null;
        })
      : draw(),
    layer,
  );
  const run = runOf(input, { result, decided, seat, drawing, owned, layer });
  if (!isThenable(result)) settleDecided();
  else
    (result as Promise<ReactNode>).then(
      (node) => {
        run.isDrawn = true;
        run.drawn = node;
        run.asker = drawing.asker;
        run.refusedAt = refusedAt;
        run.admittedKey = admittedKey;
        run.isEmptied = !!refusedAt || hasLeft;
        run.redirected = run.isEmptied || RouteRun.hasRedirectedSince(redirectsBefore);
        settleDecided();
      },
      (error: unknown) => {
        settleDecided();
        run.leavesDrawn = hasBroken ? staysDrawn(error, run.standing?.asker) : isUnreachable(error);
        logFailure(layer, run, error);
        if (!input.location && RouteRun.hasRedirectedSince(redirectsBefore)) return;
        run.failure = { error };
        run.onFailure?.();
      },
    );
  return run;
}

type StartedRun = Pick<RenderedRoute, "result" | "decided" | "seat" | "drawing" | "owned"> & { layer: string };
function runOf(input: LayerRunInput, { layer, ...started }: StartedRun): RenderedRoute {
  const { result } = started;
  return {
    ...started,
    render: input.routeRender.render,
    entryId: input.location?.entryId,
    argsKey: input.argsKey,
    placeKey: placeKeyOf(input.routeRender, input.params, input.searchParams),
    record: isThenable(result) ? CsrFrameDump.track(layer, result as Promise<ReactNode>) : null,
    redirected: false,
    isEmptied: false,
    refusedAt: null,
    admittedKey: null,
    drawn: isThenable(result) ? null : (result as ReactNode),
    isTaken: false,
    isHanded: false,
    failure: null,
    retried: null,
    isRedraw: false,
    leavesDrawn: false,
    wasKept: false,
    asker: started.drawing.asker,
    standing: null,
    shown: null,
    isDrawn: !isThenable(result),
    afterRefusal: false,
    passedOver: false,
    refreshEpoch: input.refreshEpoch,
    breakpoints: ScreenBreakpoint.drawnOf(input.routeRender.render),
    onFailure: null,
    onPassedOver: null,
    prestartedBelow: null,
  };
}

//? useFetch drops a rejection, so a render that throws would leave its layer blank with nothing in the console.
function logFailure(layer: string, run: RenderedRoute, error: unknown) {
  if (run.isRedraw && run.leavesDrawn) Logger.warn(`${layer} stays as it was last drawn: ${String(error)}`);
  else if (run.retried && isUnreachable(error)) Logger.warn(`${layer} is still out of reach: ${String(error)}`);
  else if (run.owned) Logger.error(`render of ${layer} failed: ${errorStackOf(error)}`);
}

//? Under a cut several pages take from one map, and the run was started for one of them, or for its last entry. A page
//? that stays mounted (`remount: false`) is read again as it is gone back to, where the map holds what it had before.
const isStartedFor = ({ entryId, isTaken }: RenderedRoute, { location }: LayerRunInput) =>
  (!entryId || entryId === location?.entryId) && !(isTaken && location && CsrInstances.stays(location));

//? One that settled refused, redirected or failed is left: the layer asks again, as it would have mounted on its own.
function takePrestart(inherited: Map<number, RenderedRoute> | null, input: LayerRunInput): RenderedRoute | null {
  const run = inherited?.get(input.index);
  if (!run || run.render !== input.routeRender.render || !isStartedFor(run, input)) return null;
  inherited?.delete(input.index);
  const isSame = run.argsKey === input.argsKey && run.refreshEpoch === input.refreshEpoch;
  if (!isSame || run.refusedAt || run.redirected || run.failure || run.passedOver || run.drawing.isFormers) return null;
  run.owned = true;
  run.isTaken = true;
  return run;
}

//? What a layer drawn ahead holds is taken as it is, refused or failed too, as a page drawn out of sight comes on
//? screen with what it has. A layer whose args stay the same shows its own run on where the one made ahead failed.
function runAheadOf(
  entryId: string | undefined,
  index: number,
  rendered: RenderedRoute | null,
  asked: LayerRun,
): RenderedRoute | null {
  const run = AheadRuns.of(entryId, index);
  if (!run || run === rendered || mustRerun(run, { ...asked, returned: false })) return null;
  return run.failure && !mustRerun(rendered, asked) ? null : run;
}

//? In a page that stays mounted (`remount: false`), what a layer drew last may be of the address before. A run taken
//? over once it is drawn is drawn in that very commit, which its promise is a microtask late for.
const useDrawn = (run: RenderedRoute | null, isOfPage: ((run: RenderedRoute) => boolean) | null) => {
  const lastRef = useRef<RenderedRoute | null>(null);
  const settled = useFetch(run?.result ?? null, { keepPrevious: true });
  const fulfilled = settled.fulfilled || (!!run?.isHanded && run.isDrawn);
  //? A settled run that still held the one before it would hold every earlier draw of its page through it.
  if (fulfilled && run) run.shown = null;
  if (fulfilled) lastRef.current = run;
  else if (run?.isHanded && run.shown) lastRef.current = run.shown;
  else if (run) run.shown = lastRef.current;
  if (!isOfPage) return settled;
  const { current: last } = lastRef;
  return { fulfilled, value: last && isOfPage(last) ? last.drawn : null };
};

function prestartBelow(
  renders: RouteRender[],
  input: LayerRunInput,
  inherited: Map<number, RenderedRoute> | null,
): Map<number, RenderedRoute> | null {
  const below = new Map(inherited);
  for (let index = input.index + 1; index < renders.length; index++) {
    const routeRender = renders[index];
    const started = below.get(index);
    if (!routeRender || !CsrPageReadiness.isAsync(routeRender) || (started && isStartedFor(started, input))) continue;
    const argsKey = argsKeyOf(routeRender, input.params, input.searchParams);
    const own = { ...input, routeRender, index, argsKey, isAsyncRender: true, before: undefined };
    below.set(index, startRun(own, false));
  }
  return below.size ? below : inherited;
}

//? A refused location draws nothing of what it refused, whatever the layer drew for another, nor while it is asked again.
function isRefusedAt(rendered: RenderedRoute | null, locationId: string | null, fulfilled: boolean): boolean {
  return (!!locationId && rendered?.refusedAt === locationId) || (!!rendered?.afterRefusal && !fulfilled);
}

//? A page of the server the app has left keeps what it shows, and one drawn afresh meanwhile shows its fallback alone.
const useHeldPage = (entryId: string | undefined, activity: ReturnType<typeof usePageActivity>) => {
  const drawnAsRef = useRef<{ entryId: string | undefined } | null>(null);
  //? A `cache` route's page is one for all its entries, and shows the next what it drew for the last.
  if (drawnAsRef.current && drawnAsRef.current.entryId !== entryId) {
    CsrServer.noteAs(entryId, CsrServer.of(drawnAsRef.current.entryId));
    drawnAsRef.current = { entryId };
  }
  const isHeld = CsrServer.isHeld(entryId, activity === "current");
  if (!isHeld && !drawnAsRef.current) {
    CsrServer.note(entryId);
    drawnAsRef.current = { entryId };
  }
  return { isHeld, isUndrawn: !drawnAsRef.current };
};

interface GuardedLayer {
  guarded: LayerRunInput["guarded"];
  guardKey: string | null;
  activity: ReturnType<typeof usePageActivity>;
  locationId: string | null;
  path: string;
  isShown: (locationId: string | null) => boolean;
  mayAsk: boolean;
}
interface LayerHold {
  renderedRef: RefObject<RenderedRoute | null>;
  line: LineReturn;
  redraw: () => void;
}
//? A verdict lasts while a layer of its location is on screen. One that lapsed while the page was away, or a key that
//? moved on args this layer does not read, is asked in the background: what the layer drew stays until a refusal,
//? which moves the router and blanks the layer, or a failure, which shows as a render's would. A refusal that lands
//? once the page is off screen, or a kept layout draws another page, blanks nothing: it is asked again when shown.
const useBackgroundVerdict = (layer: GuardedLayer, { renderedRef, line, redraw }: LayerHold) => {
  const { guarded, guardKey, activity, locationId, path, isShown, mayAsk } = layer;
  useEffect(() => {
    const rendered = renderedRef.current;
    if (!guarded || !guardKey || !mayAsk || !rendered || CsrGuards.asked(guardKey)) return;
    if (rendered.refusedAt === locationId || rendered.failure) return;
    //? Read here, since the server may have changed after the render this effect is of.
    if (CsrServer.isHeld(guarded.entryId, activity === "current")) return;
    CsrGuards.of(guarded).then(
      (admitted) => {
        if (admitted || renderedRef.current !== rendered) return;
        if (!isShown(locationId)) return;
        renderedRef.current = {
          ...rendered,
          result: null,
          record: null,
          redirected: true,
          isEmptied: true,
          refusedAt: locationId,
          admittedKey: null,
        };
        redraw();
      },
      (error: unknown) => {
        Logger.error(`the guards of ${path} failed: ${errorStackOf(error)}`);
        if (renderedRef.current !== rendered) return;
        if (isUnreachable(error)) return line.owe();
        rendered.failure = { error };
        redraw();
      },
    );
  }, [guardKey, activity]);
};

interface DrawnProps {
  props: Pick<RenderLayerProps, "params" | "searchParams">;
  guardKey: string | null;
  entryId: string | undefined;
}

//? One still on its way stands for nothing itself, but for what the run before it drew.
function standingRunOf(rendered: RenderedRoute | null, next: RenderedRoute): RenderedRoute | null {
  if (!rendered || rendered.render !== next.render || rendered.argsKey !== next.argsKey) return null;
  if (rendered.refusedAt || rendered.redirected || rendered.failure) return null;
  return rendered.isDrawn ? rendered : rendered.standing;
}

//? A layer the line failed runs again by itself as the line returns: marked passed over, it keeps what it drew and asks
//? as soon as its page is in front, which one parked meanwhile is not.
const useOwedRun = (renderedRef: RefObject<RenderedRoute | null>, redraw: () => void) => {
  const [line] = useState(
    () =>
      new LineReturn(() => {
        if (renderedRef.current) renderedRef.current = { ...renderedRef.current, passedOver: true };
        redraw();
      }),
  );
  useEffect(
    () => () => {
      if (line.owed && renderedRef.current) renderedRef.current = { ...renderedRef.current, passedOver: true };
      line.settle();
    },
    [],
  );
  return line;
};

//? A run the line fails is owed, and so is one that broke as it drew again what the layer shows, which stays on screen. A
//? first one shows the notice, whose button need not be pressed once the line is back.
function followRun(
  next: RenderedRoute,
  renderedRef: RefObject<RenderedRoute | null>,
  line: LineReturn,
  redraw: () => void,
) {
  next.onFailure = () => {
    if (renderedRef.current !== next) return;
    const isKept = next.isRedraw && next.leavesDrawn;
    if (isKept) {
      const { refreshEpoch } = next;
      CsrPageErrors.kept(next.failure?.error);
      const stays = { failure: null, passedOver: false, wasKept: true, refreshEpoch };
      renderedRef.current = { ...(next.standing ?? next), ...stays };
    }
    if (isKept || isUnreachable(next.failure?.error)) line.owe();
    redraw();
  };
  next.onPassedOver = next.onFailure;
  if (next.isHanded && isUnreachable(next.failure?.error)) line.owe();
  void next.decided.then(() => {
    if (next.failure || next.passedOver) return;
    if (next.standing?.wasKept) CsrPageErrors.renewed();
    next.standing = null;
    line.settle();
  });
}

const useDecided = (renderedRef: RefObject<RenderedRoute | null>) => {
  const above = useContext(aboveContext);
  const decided = useCallback(async () => {
    await above();
    await renderedRef.current?.decided;
  }, [above]);
  return { above, decided };
};

//? Only a stack entry's page has an entry id: the root layouts, drawn outside any page's wrapper, report for none.
const useLayerReadiness = (entryId: string | undefined, isLoading: boolean, isNotice: boolean) => {
  const layerId = useId();
  useEffect(() => {
    if (entryId) CsrPageReadiness.report(entryId, layerId, isLoading, isNotice);
  }, [entryId, isLoading, isNotice]);
  useEffect(() => (entryId ? () => CsrPageReadiness.drop(entryId, layerId) : undefined), [entryId]);
};

interface LayerRun {
  render: RouteRender["render"];
  argsKey: string;
  returned: boolean;
  locationId: string | null;
  guardKey: string | null;
  isAsyncRender: boolean;
  isPage: boolean;
  refresh: ReturnType<typeof CsrRefresh.current>;
}
//? Rerun only when the render itself (a hot update) or the args it reads change: any other re-render would refetch.
function mustRerun(rendered: RenderedRoute | null, run: LayerRun): boolean {
  if (!rendered || rendered.render !== run.render || rendered.argsKey !== run.argsKey || rendered.passedOver)
    return true;
  //? A cached page back on screen reruns a render that redirected: signed out, a layout redirects to the sign-in
  //? page, and kept, it would stay blank after the sign-in brings the person back. One that failed may answer by now.
  if (run.returned && (rendered.redirected || rendered.failure)) return true;
  //? A guard may move the router within its own route (a merged id, a defaulted query), which keeps this layer
  //? mounted, perhaps with args no guard reads: the location it refused is gone, so it asks the new one.
  if (rendered.refusedAt && rendered.refusedAt !== run.locationId) return true;
  //? A sync layer let in under this key before and not now: the verdict lapsed while its page was parked.
  if (!run.isAsyncRender && rendered.admittedKey === run.guardKey) return true;
  //? A refresh reruns the location it was asked on and the root layouts every page draws under, never a parked page.
  if (rendered.refreshEpoch === run.refresh.epoch) return false;
  //? Asked for the page alone, a layout keeps what it drew and its old epoch, so the next whole refresh still reruns it.
  if (run.refresh.scope === "page" && !run.isPage) return false;
  return run.locationId === null || run.refresh.locationId === run.locationId;
}

function traceRender(result: ReactNode | Promise<ReactNode>, layer: string): ReactNode | Promise<ReactNode> {
  if (!isThenable(result)) return result;
  debugFrame("layer.render", { layer });
  (result as Promise<ReactNode>).then(
    () => debugFrame("layer.settle", { layer }),
    (error: unknown) =>
      debugFrame("layer.fail", { layer, message: error instanceof Error ? error.message : String(error) }),
  );
  return result;
}

function composeLoadingFallback(renders: RouteRender[], params: Record<string, string>): ReactNode {
  let element: ReactNode = null;
  for (let i = renders.length - 1; i >= 0; i--) {
    const Loading = renders[i]?.Loading;
    if (!Loading) continue;
    element = Loading({ params, children: element } as never) as ReactNode;
  }
  return element;
}
