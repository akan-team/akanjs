import { Logger, parseAkanI18nEnv } from "akanjs/common";
import { csrLocation } from "./csrLocation";
import { CsrRuntimeParams } from "./csrRuntimeParams";
import { DeepLinkStack } from "./deepLinkStack";
import { LaidUnder } from "./laidUnder";
import { joinHref, normalizeDeepLinkHref, normalizeRouteManifestPath, splitHref } from "./routePath";
import type { DeepLinkOptions, RouteManifest, RouteOptions } from "./router";
import type { RouterAddress } from "./routerAddress";
import type { RouterMoves } from "./routerMoves";
import { TranslatorState } from "./translatorState";
import { VisitorMove } from "./visitorMove";

const DEEP_LINK_STACK_STEP_DELAY = 450;

interface DeepLinksOwner {
  address: RouterAddress;
  moves: RouterMoves;
  move: (kind: "push" | "replace", href: string, routeOptions: RouteOptions) => void | Promise<void>;
  laysUnder: () => boolean;
}

/** Opens the app's page a link from outside names, over the pages the route manifest lays under it. */
export class DeepLinks {
  #stack = new DeepLinkStack([]);
  #indexPath = "/";
  /** The page of a link an SSR app asks its server for. */
  #step: Promise<void> | null = null;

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
    const { address, moves } = this.owner;
    const linkHref = normalizeDeepLinkHref(href);
    const { locales } = parseAkanI18nEnv();
    const [linkPath, currentPath] = [linkHref, csrLocation.pathname].map((page) => this.#pathOf(page));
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
        return this.#open(kind, stack, routeOptions);
      });
    const texts = linkLang && linkLang !== address.lang ? TranslatorState.get().locales?.pending(linkLang) : null;
    void (texts ? texts.then(() => VisitorMove.make(enter)) : VisitorMove.make(enter));
    return true;
  }

  #pathOf(href: string) {
    return DeepLinkStack.routePathOf(splitHref(href).path, this.owner.address.prefix, parseAkanI18nEnv().locales);
  }

  /**
   * Makes a `replace`, one nobody pressed only once the page of a link on its way has come. An SSR app runs nothing of
   * that page before, so it is of the page the link leaves: it is made if the link is given up, and a page come back to
   * asks anew.
   */
  makeAfterStep(replace: () => void | Promise<void>): void | Promise<void> {
    if (!this.#step || VisitorMove.isPressed) return replace();
    const { moves } = this.owner;
    const { pressed } = moves;
    const entry = csrLocation.entry();
    return this.#step.then(() => {
      if (csrLocation.entry() === entry && moves.pressed === pressed) return this.makeAfterStep(replace);
    });
  }

  #take(kind: "push" | "replace", href: string, routeOptions: RouteOptions) {
    const moved = this.owner.move(kind, href, routeOptions);
    const end = () => {
      if (this.#step === step) this.#step = null;
    };
    const step: Promise<void> = Promise.resolve(moved).then(end, end);
    this.#step = step;
    return moved;
  }

  #open(kind: "push" | "replace", stack: string[], routeOptions: RouteOptions) {
    const { address, moves, move } = this.owner;
    if (this.owner.laysUnder()) {
      const href = stack[stack.length - 1];
      //? A push may land over another page than the one it is asked on, so all of them go along and the stack takes those
      //? it lacks.
      const pages = kind === "push" ? this.#stack.underOf(this.#pathOf(href)) : stack.slice(0, -1);
      const under = pages.map((page) => CsrRuntimeParams.carry(address.pathInfo(page).href));
      return move(kind, href, LaidUnder.carry(routeOptions, under));
    }
    const { pressed } = moves;
    const moved = this.#take(kind, stack[0], routeOptions);
    stack.slice(1).forEach((target, index) => {
      setTimeout(
        () => {
          //? What the visitor pressed meanwhile is the newer wish; a page opened on the way that leaves by itself is not.
          if (moves.pressed !== pressed) return;
          moves.track(VisitorMove.make(() => this.#take("push", target, routeOptions)));
        },
        DEEP_LINK_STACK_STEP_DELAY * (index + 1),
      );
    });
    return moved;
  }
}
