import { csrLocation, type PathRoute, RouteDefinition, RouteGuards, router } from "akanjs/client";
import { RouteGuardRuns } from "../client/routeGuardRuns";
import { sessionIdentity } from "../client/sessionIdentity";
import { CsrDeparture, type CsrDepartureEnd } from "./CsrDeparture";
import { CsrPendingNavigation } from "./csrPendingNavigation";

interface GuardedLocation {
  entryId?: string;
  pathRoute: PathRoute;
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
  pathname?: string;
  search?: string;
}

/**
 * A CSR navigation's route guards, run before any of its layers draws. On the client a guard refuses by moving the
 * router — `router.redirect` and `getSelf`'s `router.replace` return there instead of throwing — so a move made while
 * one ran ends the chain, unless the router stays on or heads to the guarded entry: a guard sends the visitor away,
 * and a tap made while it waited on the network may as well come back.
 */
export class CsrGuards {
  //? Keyed, not tied to the location object: the path context makes a new one on every render, so a layer mounting
  //? after its parent drew would run the chain again.
  static readonly #runs = new Map<string, Promise<boolean>>();
  static readonly #admitted = new Set<string>();
  static readonly #holds = new Map<string, number>();
  //? Keys whose last layer let go while their run was in flight: the run forgets itself as it settles.
  static readonly #released = new Set<string>();
  static readonly #keptRuns = 64;
  //? The account each key's guards last let in, past the verdict itself. A page under the one in front draws on this: its
  //? guards cannot be asked there, since nothing tells a move they make from one the visitor makes meanwhile.
  static readonly #lastAdmitted = new Map<string, string>();

  static declared({ pathRoute }: GuardedLocation): boolean {
    return CsrGuards.#rendersOf(pathRoute).some((render) => !!render?.guard);
  }

  //? By what the guards read, so a move none of them sees (a query only the page reads) keeps their verdict.
  static keyOf({ entryId, pathRoute, params, searchParams }: GuardedLocation): string {
    const reads = CsrGuards.#rendersOf(pathRoute).flatMap((render) =>
      render?.guard ? [RouteDefinition.renderArgsKey(render.guard, { params, searchParams }, { isPage: true })] : [],
    );
    return `${entryId ?? ""} ${pathRoute.path} ${reads.join(" ")}`;
  }

  /** `false` when a guard sent the visitor elsewhere: the location's layers draw nothing. */
  static of(location: GuardedLocation): Promise<boolean> {
    const key = CsrGuards.keyOf(location);
    const kept = CsrGuards.#runs.get(key);
    if (kept) return kept;
    const run = CsrGuards.#run(location);
    CsrGuards.#runs.set(key, run);
    for (const oldest of CsrGuards.#runs.keys()) {
      if (CsrGuards.#runs.size <= CsrGuards.#keptRuns) break;
      if (!CsrGuards.#holds.has(oldest)) CsrGuards.#forget(oldest);
    }
    //? Only an admitting run is kept: a refused or failed one runs again when its cached page is back on screen (signed
    //? in by then) or its layer is retried.
    const settle = (admitted: boolean) => {
      if (CsrGuards.#runs.get(key) !== run) return;
      if (admitted) CsrGuards.#remember(key, sessionIdentity());
      else CsrGuards.#lastAdmitted.delete(key);
      if (admitted && !CsrGuards.#released.has(key)) CsrGuards.#admitted.add(key);
      else CsrGuards.#forget(key);
    };
    run.then(settle, () => settle(false));
    return run;
  }

  /** Whether the guards of the location `key` names let the visitor in, known without waiting. */
  static admitted(key: string): boolean {
    return CsrGuards.#admitted.has(key);
  }

  /** Whether the guards let this same account in the last time `key` was in front. */
  static wasAdmitted(key: string): boolean {
    const account = CsrGuards.#lastAdmitted.get(key);
    return account !== undefined && account === sessionIdentity();
  }

  /** The account a location's guards last let in, for a reload to hand back to `restoreAdmitted`. */
  static admittedAccount(location: GuardedLocation): string | undefined {
    return CsrGuards.#lastAdmitted.get(CsrGuards.keyOf(location));
  }

  static restoreAdmitted(location: GuardedLocation, account: string) {
    CsrGuards.#remember(CsrGuards.keyOf(location), account);
  }

  /** Whether a verdict for `key` is held or on its way. */
  static asked(key: string): boolean {
    return CsrGuards.#runs.has(key);
  }

  //? A verdict lasts while a layer of its location is on screen (a parked page's effects are cleaned up too): a page
  //? drawn again after it left asks again, since the session may have changed in between.
  static hold(key: string): () => void {
    CsrGuards.#holds.set(key, (CsrGuards.#holds.get(key) ?? 0) + 1);
    CsrGuards.#released.delete(key);
    return () => {
      const holds = (CsrGuards.#holds.get(key) ?? 1) - 1;
      if (holds > 0) {
        CsrGuards.#holds.set(key, holds);
        return;
      }
      CsrGuards.#holds.delete(key);
      //? A tick later, as StrictMode releases and holds again within one commit. A run in flight stays, so a page back
      //? before it settles asks no second time; it forgets itself as it settles unless its key is held again.
      queueMicrotask(() => {
        if (CsrGuards.#holds.has(key)) return;
        if (CsrGuards.#admitted.has(key)) CsrGuards.#forget(key);
        else if (CsrGuards.#runs.has(key)) CsrGuards.#released.add(key);
      });
    };
  }

  static expire(location: GuardedLocation) {
    CsrGuards.#forget(CsrGuards.keyOf(location));
  }

  static #remember(key: string, account: string) {
    CsrGuards.#lastAdmitted.delete(key);
    CsrGuards.#lastAdmitted.set(key, account);
    for (const oldest of CsrGuards.#lastAdmitted.keys()) {
      if (CsrGuards.#lastAdmitted.size <= CsrGuards.#keptRuns) break;
      CsrGuards.#lastAdmitted.delete(oldest);
    }
  }

  static #forget(key: string) {
    CsrGuards.#runs.delete(key);
    CsrGuards.#admitted.delete(key);
    CsrGuards.#released.delete(key);
  }

  static async #run(location: GuardedLocation): Promise<boolean> {
    const { pathRoute, params, searchParams, pathname, search } = location;
    const redirects = router.redirectCount();
    let navigations = router.navigationCount();
    //? The target's own, language too: a pushed entry's guards run before the browser's URL moves to it, and an older
    //? history entry keeps the language it was visited in.
    const path =
      pathname === undefined ? undefined : `${router.routeOf(pathname, params.lang)}${search ? `?${search}` : ""}`;
    const guards = CsrGuards.#rendersOf(pathRoute).flatMap((render) => render?.guard ?? []);
    for (let at = 0; at < guards.length;) {
      let failure: { error: unknown } | null = null;
      try {
        await RouteGuardRuns.run(() => guards[at]({ params, searchParams, path }));
      } catch (error) {
        failure = { error };
      }
      const end = router.navigationCount() === navigations ? "here" : await CsrGuards.#endOf(location, redirects);
      if (end === "left") return false;
      navigations = router.navigationCount();
      //? The move given up may have been this guard's refusal, which only it can tell from a tap: it is asked again.
      if (end === "again") continue;
      if (failure) {
        const refusal = RouteGuards.refusalOf(failure.error);
        if ((refusal as { digest?: unknown } | null)?.digest !== "AKAN_NOT_FOUND") throw refusal;
        router.notFound();
        return false;
      }
      at += 1;
    }
    return true;
  }

  //? A move none of the guards made, such as a tab tapped while one waited on the network, leaves the router on or
  //? heading to the entry; a refusal's never does. A move still under way from the entry is waited out, since a
  //? guard's own move may be drawn ahead before it lands.
  static async #endOf({ entryId }: GuardedLocation, redirects: number): Promise<CsrDepartureEnd> {
    if (!entryId || router.redirectCount() !== redirects) return "left";
    const { href } = csrLocation;
    await CsrDeparture.moveBegun();
    for (let isLeaving = false; ; isLeaving = true) {
      const targetId = CsrPendingNavigation.targetId();
      if (targetId === entryId) return "here";
      if ((csrLocation.state as { akanEntryId?: string } | null)?.akanEntryId !== entryId) return "left";
      if (!targetId) return isLeaving && csrLocation.href === href ? "again" : "here";
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }

  static #rendersOf(pathRoute: PathRoute) {
    return [...pathRoute.renderRootLayouts, ...pathRoute.renderLayouts, pathRoute.renderPage];
  }
}
