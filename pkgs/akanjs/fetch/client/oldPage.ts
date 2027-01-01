import { getEnv } from "akanjs/base";
import type {} from "../../client/pageNotices";

declare global {
  /** When the build a server-drawn document came from was made; a built CSR document names it on its `<base>`. */
  var __AKAN_BUILT_AT__: number | undefined;
}

//? On the error itself: the stores and the client they call may sit in bundles that share no module state.
const mark = Symbol.for("akan.oldPage");
let isTold = false;

const pageBuiltAt = () =>
  globalThis.__AKAN_BUILT_AT__ ?? Number(document.querySelector<HTMLElement>("base")?.dataset.akanBuiltAt);

//? Another app may answer on the same host, under a path of its own.
const isOwnServer = (url: string) => {
  try {
    return url.replace(/^ws/, "http").startsWith(`${getEnv().serverHttpUri}/`);
  } catch {
    return false;
  }
};

/**
 * Asks the person to take the newer version where `error` is the refusal of a call it has no more; `true` if asked.
 * What no press began (`isPressed`) asks once in the page's life, or it would bring back what the person has closed.
 */
export const asksForNewPage = (error: unknown, isPressed = true): boolean => {
  if (typeof error !== "object" || !error || !(mark in error)) return false;
  if (isTold && !isPressed) return true;
  const isAsked = !!globalThis.__AKAN_ASK_RELOAD__?.(() => window.location.reload(), true, "base.newVersion");
  isTold ||= isAsked;
  return isAsked;
};

/** Marks the refusal of a call that the page's own server, of a later build than the page, has no more. */
export const notedOldPage = <E extends object>(error: E, refusal: unknown, url: string): E => {
  const { builtAt } = refusal as { builtAt?: unknown };
  if (typeof document === "undefined" || typeof builtAt !== "number") return error;
  if (!(pageBuiltAt() < builtAt) || !isOwnServer(url)) return error;
  Reflect.defineProperty(error, mark, { value: true });
  asksForNewPage(error, false);
  return error;
};
