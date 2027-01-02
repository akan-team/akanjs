import { fragmentIdOf } from "./fragment";
import type { RouteOptions } from "./router";

/** The move to the page on screen in another language, which leaves the visitor where they are on it. */
export interface LangTurnOptions extends RouteOptions {
  staysInPlace?: boolean;
}

const isOnScreen = (id: string) =>
  [...document.querySelectorAll(`[id="${CSS.escape(id)}"]`)].some((section) => {
    const { top } = section.getBoundingClientRect();
    //? The pages under the one on screen in an app are laid out behind it, and may use the same id.
    const isShown = section.getClientRects().length > 0 && !section.closest("[inert]");
    return isShown && top > -2 && top < window.innerHeight;
  });

/** None where the section the address names is on screen: a page of other lengths is then opened at it again. */
export const langTurnOptions = (hash: string): LangTurnOptions | undefined => {
  const id = fragmentIdOf(hash);
  return id && isOnScreen(id) ? undefined : { scrollToTop: false, staysInPlace: true };
};
