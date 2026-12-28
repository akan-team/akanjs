import { type PathRoute, RouteDefinition, type RouteGuard, RouteGuards, router } from "akanjs/client";
import { RedirectCircle } from "../client/redirectCircle";
import { sessionIdentity } from "../client/sessionIdentity";
import { isServerSwitched } from "../fetch/client/serverSwitched";
import { CsrDeparture, type CsrDepartureEnd } from "./CsrDeparture";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrServer } from "./CsrServer";
import { WebkitError } from "./webkitError";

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
 * router — `router.redirect` and `getSelf`'s `router.replace` return there instead of throwing — so its verdict waits
 * for where the visitor ends up. A location is refused only once they have left it. One they are still on after a
 * move, given up or led back, is asked again: nothing would draw it otherwise.
 */
export class CsrGuards {
  //? Keyed, not tied to the location object: the path context makes a new one on every render, so a layer mounting
  //? after its parent drew would run the chain again.
  static readonly #runs = new Map<string, Promise<boolean>>();
  //? With the server they let the visitor in on: who may see a page is each server's own to say.
  static readonly #admitted = new Map<string, string | null>();
  static readonly #holds = new Map<string, number>();
  //? Keys whose last layer let go while their run was in flight: the run forgets itself as it settles.
  static readonly #released = new Set<string>();
  //? Keys let in before a refresh for a page the visitor has not seen since: whether its guards are due to be asked
  //? again, and how often they were. A guard may ask for a refresh itself each time it runs, hence the limit.
  static readonly #outdated = new Map<string, { isDue: boolean; times: number }>();
  static readonly #asksAgainLimit = 2;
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
    CsrGuards.#forgetOfLastServer(key);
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
      if (admitted && !CsrGuards.#released.has(key)) CsrGuards.#admitted.set(key, CsrServer.active);
      else CsrGuards.#forget(key);
    };
    run.then(settle, () => settle(false));
    return run;
  }

  /** Whether the guards of the location `key` names let the visitor in, known without waiting. */
  static admitted(key: string): boolean {
    CsrGuards.#forgetOfLastServer(key);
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
    CsrGuards.#forgetOfLastServer(key);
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

  /**
   * A refresh asks the guards of `shown`, the page on screen, again. A page `isUnseen` as yet, such as one on its way
   * there, goes on as its own guards let it in, and they are asked again only if it fails.
   */
  static refresh(shown: GuardedLocation, isUnseen: (entryId: string) => boolean) {
    if (CsrGuards.declared(shown)) {
      const key = CsrGuards.keyOf(shown);
      const times = CsrGuards.#isAskedAgain(key) ? (CsrGuards.#outdated.get(key)?.times ?? 0) : 0;
      if (times < CsrGuards.#asksAgainLimit) {
        CsrGuards.#forget(key);
        if (times) CsrGuards.#outdated.set(key, { isDue: false, times: times + 1 });
      }
    }
    for (const key of CsrGuards.#runs.keys()) {
      if (!isUnseen(key.slice(0, key.indexOf(" ")))) continue;
      const { times } = CsrGuards.#outdated.get(key) ?? { times: 0 };
      if (times < CsrGuards.#asksAgainLimit) CsrGuards.#outdated.set(key, { isDue: true, times });
    }
  }

  /** The visitor sees the page: how it goes on from here is not for a refresh of the past. */
  static stand(key: string) {
    CsrGuards.#outdated.delete(key);
  }

  /**
   * Whether a page that has failed is to wait for its guards before it shows that: what refused its reads may be what
   * they send the visitor away for.
   */
  static asksAgain(location: GuardedLocation): boolean {
    const key = CsrGuards.keyOf(location);
    if (!CsrGuards.isOutdated(key)) return CsrGuards.#isAskedAgain(key);
    const times = (CsrGuards.#outdated.get(key)?.times ?? 0) + 1;
    CsrGuards.#forget(key);
    CsrGuards.#outdated.set(key, { isDue: false, times });
    void CsrGuards.of(location);
    return true;
  }

  static isOutdated(key: string | null): boolean {
    return key !== null && !!CsrGuards.#outdated.get(key)?.isDue;
  }

  static #isAskedAgain(key: string): boolean {
    return !!CsrGuards.#outdated.get(key)?.times && CsrGuards.#runs.has(key) && !CsrGuards.#admitted.has(key);
  }

  static #remember(key: string, account: string) {
    CsrGuards.#lastAdmitted.delete(key);
    CsrGuards.#lastAdmitted.set(key, account);
    for (const oldest of CsrGuards.#lastAdmitted.keys()) {
      if (CsrGuards.#lastAdmitted.size <= CsrGuards.#keptRuns) break;
      CsrGuards.#lastAdmitted.delete(oldest);
    }
  }

  static #forgetOfLastServer(key: string) {
    const server = CsrGuards.#admitted.get(key);
    if (server !== undefined && server !== CsrServer.active) CsrGuards.#forget(key);
  }

  static #forget(key: string) {
    CsrGuards.#runs.delete(key);
    CsrGuards.#admitted.delete(key);
    CsrGuards.#released.delete(key);
    CsrGuards.#outdated.delete(key);
  }

  static #propsOf({ params, searchParams, pathname, search }: GuardedLocation): Parameters<RouteGuard>[0] {
    //? The target's own, language too: a pushed entry's guards run before the browser's URL moves to it, and an older
    //? history entry keeps the language it was visited in.
    const path =
      pathname === undefined ? undefined : `${router.routeOf(pathname, params.lang)}${search ? `?${search}` : ""}`;
    return { params, searchParams, path };
  }

  static async #run(asked: GuardedLocation): Promise<boolean> {
    let location = asked;
    const { pathRoute } = location;
    const guards = CsrGuards.#rendersOf(pathRoute).flatMap((render) => render?.guard ?? []);
    for (let at = 0; at < guards.length;) {
      const props = CsrGuards.#propsOf(location);
      if (RedirectCircle.ends()) throw CsrGuards.circleAt(props.path ?? pathRoute.path);
      const { end, failure, answeredOn } = await CsrGuards.#ask(guards[at], props, location);
      const now = end === "left" ? null : CsrGuards.#standing(location);
      if (!now) return false;
      location = now;
      //? The app changed its server once the guard had answered, not the guard as it ran.
      if (answeredOn !== undefined && answeredOn !== CsrServer.active) {
        at = 0;
        continue;
      }
      //? The move given up may have been this guard's refusal, which only it can tell from a tap: it is asked again.
      if (end === "again") continue;
      if (failure) throw failure.error;
      at += 1;
    }
    return true;
  }

  //? The entry may have another address by now. One that its guards read is another question, asked for itself, and a
  //? refusal of the old one would send the visitor off a page it does not speak of.
  static #standing(location: GuardedLocation): GuardedLocation | null {
    const now = CsrPendingNavigation.current();
    if (!now?.entryId || now.entryId !== location.entryId) return location;
    return CsrGuards.keyOf(now) === CsrGuards.keyOf(location) ? now : null;
  }

  static circleAt(path: string): WebkitError {
    return new WebkitError(
      "redirectCircle",
      `[csr] ${path} was not opened: ${RedirectCircle.limit} pages in a row redirected, each to the next. Give one of them a condition under which it stays`,
    );
  }

  static async #ask(guard: RouteGuard, props: Parameters<RouteGuard>[0], location: GuardedLocation) {
    const run = CsrDeparture.runOf(location.entryId);
    let answeredOn: string | null | undefined;
    const answered = run.call(async () => {
      try {
        await guard(props);
        answeredOn = CsrServer.active;
        return null;
      } catch (error) {
        const refusal = RouteGuards.refusalOf(error);
        if ((refusal as { digest?: unknown } | null)?.digest !== "AKAN_NOT_FOUND") return { error: refusal };
        router.notFound();
        return null;
      }
    });
    //? A guard may go on after its redirect for long, or stop itself there with a promise that never settles.
    const sentAway = run.sentOn.then(async () => {
      await CsrDeparture.endOf(location, run);
      return null;
    });
    const failure = await Promise.race([answered, sentAway]);
    const end: CsrDepartureEnd = await CsrDeparture.endOf(location, run, isServerSwitched(failure?.error));
    return { end, failure, answeredOn };
  }

  static #rendersOf(pathRoute: PathRoute) {
    return [...pathRoute.renderRootLayouts, ...pathRoute.renderLayouts, pathRoute.renderPage];
  }
}
