import { Logger, parseAkanI18nEnv } from "akanjs/common";
import { csrLocation } from "./csrLocation";
import { DeepLinkStack } from "./deepLinkStack";
import { joinHref, normalizeDeepLinkHref, normalizeRouteManifestPath, splitHref } from "./routePath";
import type { DeepLinkOptions, RouteManifest, RouteOptions } from "./router";
import type { RouterAddress } from "./routerAddress";
import type { RouterMoves } from "./routerMoves";
import { TranslatorState } from "./translatorState";

const DEEP_LINK_STACK_STEP_DELAY = 450;

interface DeepLinksOwner {
  address: RouterAddress;
  moves: RouterMoves;
  move: (kind: "push" | "replace", href: string, routeOptions: RouteOptions) => void | Promise<void>;
}

/** Opens the app's page a link from outside names, over the pages the route manifest lays under it. */
export class DeepLinks {
  #stack = new DeepLinkStack([]);
  #indexPath = "/";

  constructor(private readonly owner: DeepLinksOwner) {}

  /** The app's first page, which stands under a link that has nothing else under it. */
  get indexPath() {
    return this.#indexPath;
  }

  readManifest(routeManifest: RouteManifest | string[] | undefined, indexPath: string | undefined) {
    const manifest = Array.isArray(routeManifest) ? { routes: routeManifest } : routeManifest;
    const routePathOf = (path: string) => normalizeRouteManifestPath(path, this.owner.address.prefix);
    this.#stack = new DeepLinkStack(
      (manifest?.routes ?? []).map(routePathOf),
      Object.entries(manifest?.stackOn ?? {}).map(([route, under]) => [routePathOf(route), routePathOf(under)]),
    );
    this.#indexPath = splitHref(indexPath ?? "/").path;
    if (this.#stack.size > 0 && !this.#stack.has(this.#indexPath)) {
      Logger.info(`[router] indexPath '${this.#indexPath}' was not found in route manifest. Falling back to '/'.`);
      this.#indexPath = "/";
    }
  }

  stackOf(href: string) {
    const { path: linkPath, search, hash } = splitHref(normalizeDeepLinkHref(href));
    const path = DeepLinkStack.routePathOf(linkPath, this.owner.address.prefix, parseAkanI18nEnv().locales);
    if (this.#stack.size > 0 && !this.#stack.has(path)) {
      Logger.info(`[router] deep link target '${path}' was not found in route manifest.`);
      return [];
    }
    const under = this.#stack.underOf(path);
    const stack = under.length ? [...under, path] : this.#stack.prefixesOf(path);
    const baseStack =
      under.length || stack.length > 1 || this.#indexPath === path || stack.includes(this.#indexPath)
        ? stack
        : [this.#indexPath, ...stack];
    const dedupedStack = baseStack.filter((candidate, index) => baseStack.indexOf(candidate) === index);
    const target = joinHref({ path, search, hash });
    return dedupedStack.map((candidate, index) => (index === dedupedStack.length - 1 ? target : candidate));
  }

  enter(href: string, { resetStack, ...routeOptions }: DeepLinkOptions) {
    const { address, moves, move } = this.owner;
    const linkHref = normalizeDeepLinkHref(href);
    const { locales } = parseAkanI18nEnv();
    const [linkPath, currentPath] = [splitHref(linkHref).path, csrLocation.pathname].map((path) =>
      DeepLinkStack.routePathOf(path, address.prefix, locales),
    );
    //? A running app keeps the screen on view under the link and lays above it only the `stackOn` screens it lacks.
    const stack = resetStack ? this.stackOf(href) : [...this.#stack.missingUnder(linkPath, currentPath), linkHref];
    if (stack.length === 0) return false;
    const kind = resetStack ? "replace" : "push";
    const linkLang = DeepLinkStack.localeOf(splitHref(linkHref).path, locales);
    //? Asked once: the steps under the page are one move.
    const enter = () =>
      moves.guarded(kind, linkHref, () => {
        //? A link naming a locale opens in it, as an address does on the web; the language setLang kept stays as it was.
        if (linkLang) address.lang = linkLang;
        const moved = move(kind, stack[0], routeOptions);
        stack.slice(1).forEach((target, index) => {
          setTimeout(() => moves.track(move("push", target, routeOptions)), DEEP_LINK_STACK_STEP_DELAY * (index + 1));
        });
        return moved;
      });
    const texts = linkLang && linkLang !== address.lang ? TranslatorState.get().locales?.pending(linkLang) : null;
    void (texts ? texts.then(enter) : enter());
    return true;
  }
}
