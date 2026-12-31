"use client";
import { isRedirectMove, type Location, type RouteOptions } from "akanjs/client";
import { serverStepOf } from "../client/serverMove";
import { VisitorMove } from "../client/visitorMove";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { CsrStack } from "./CsrStack";
import { RouteRun } from "./RouteRun";

interface OwedMove {
  href: string;
  options?: RouteOptions;
}

interface LeftPage {
  /** What it is mounted under: a page its route keeps is the same one as another entry. */
  key: string;
  back: Promise<void>;
  comeBack: () => void;
}

interface Opening {
  /** The page on screen. */
  from: string;
  to: Location;
  /** Whether it is made again for a `replace` held for the page on screen. */
  isAgain: boolean;
}

/**
 * A deep link's page on its way, and the page it is opened over. That page may leave by itself meanwhile, as an index
 * page does that sends a wide screen elsewhere, which is no newer wish than the link. So what it renders meanwhile is
 * drawn once the visitor is back on it, and so is a `replace` of it made.
 *
 * Nothing tells whose a `replace` is once its caller has awaited. One made while the link's page is still unseen is held
 * for the page on screen and the link is opened again from its start: a guard, a render or a layout of the link's page
 * that wants the visitor elsewhere asks for that again, and is then followed.
 */
export class CsrLinkOpening {
  static #now: Opening | null = null;
  /** The pages links were opened over, until the visitor is on them again or on the way to them. */
  static readonly #left = new Map<string, LeftPage>();
  static readonly #owed = new Map<string, OwedMove>();

  static begin(from: Location, to: Location, isLink: boolean) {
    const { entryId } = from;
    const last = CsrLinkOpening.#now;
    CsrLinkOpening.#comeBackTo(to);
    CsrLinkOpening.#now = null;
    if (!isLink || !entryId || entryId === to.entryId) return;
    const isAgain = last?.from === entryId && last.to.href === to.href;
    CsrLinkOpening.#now = { from: entryId, to, isAgain };
    if (CsrLinkOpening.#left.has(entryId)) return;
    let comeBack: () => void = () => undefined;
    const back = new Promise<void>((resolve) => (comeBack = resolve));
    CsrLinkOpening.#left.set(entryId, { key: CsrStack.entryKeyOf(from), back, comeBack });
  }

  /** Settles once the visitor is back on the page, or on the way to it; `undefined` for one no link was opened over. */
  static backOn(entryId: string | undefined): Promise<void> | undefined {
    return entryId ? CsrLinkOpening.#left.get(entryId)?.back : undefined;
  }

  /** The move the page asked for meanwhile, now that the visitor is on it. */
  static returnTo(location: Location): OwedMove | undefined {
    const { entryId } = location;
    if (!entryId) return;
    CsrLinkOpening.#comeBackTo(location);
    if (CsrLinkOpening.#now?.from === entryId) CsrLinkOpening.#now = null;
    const owed = CsrLinkOpening.#owed.get(entryId);
    CsrLinkOpening.#owed.delete(entryId);
    return owed;
  }

  static #comeBackTo(location: Location) {
    const key = CsrStack.entryKeyOf(location);
    for (const [entryId, left] of CsrLinkOpening.#left) {
      if (entryId !== location.entryId && left.key !== key) continue;
      left.comeBack();
      CsrLinkOpening.#left.delete(entryId);
    }
  }

  /**
   * What becomes of a `replace` asked for at `front`, the page on its way or else on screen: `kept` for a page a link was
   * opened over, `again` where it may be one of either page and the link is opened again, and `null` if it is made.
   */
  static hold(front: Location, href: string, options: RouteOptions | undefined): "kept" | "again" | null {
    if (VisitorMove.isPressed || isRedirectMove(options) || serverStepOf(options) || options?.shallow) return null;
    const mover = RouteRun.askerOf(options);
    if (mover && mover !== front.entryId && CsrLinkOpening.#left.has(mover)) {
      CsrLinkOpening.#owed.set(mover, { href, options });
      return "kept";
    }
    const opening = CsrLinkOpening.#now;
    if (!opening || opening.to.entryId !== front.entryId) return null;
    const { from, to, isAgain } = opening;
    const isUnseen = CsrPendingNavigation.targetId() === to.entryId && !CsrPageReadiness.isDrawn(to.entryId);
    if (isAgain && CsrLinkOpening.#owed.get(from)?.href === href) CsrLinkOpening.#owed.delete(from);
    if (isAgain || !isUnseen || mover === to.entryId) return null;
    CsrLinkOpening.#owed.set(from, { href, options });
    return "again";
  }
}
