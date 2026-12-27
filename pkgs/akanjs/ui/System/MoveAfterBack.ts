import { csrLocation, isRedirectMove, type RouteOptions } from "akanjs/client";
import { VisitorMove } from "../../client/visitorMove";

/** Has a move asked for right after `router.back()` wait until the browser has gone back, which would end it otherwise. */
export class MoveAfterBack {
  #landed: Promise<void> = Promise.resolve();

  back(): Promise<void> {
    this.#landed = csrLocation.back();
    return this.#landed;
  }

  make(href: string, options: RouteOptions | undefined, move: () => Promise<void> | void): Promise<void> | void {
    if (!csrLocation.isLeaving() || MoveAfterBack.#isOfPageLeft(href, options)) return move();
    const { press } = VisitorMove;
    return this.#landed.then(() => VisitorMove.as(press, move));
  }

  //? Its new query and the page it redirects to are not for the page under it.
  static #isOfPageLeft(href: string, options: RouteOptions | undefined): boolean {
    if (isRedirectMove(options)) return true;
    return !!options?.shallow && new URL(href, window.location.href).pathname === window.location.pathname;
  }
}
