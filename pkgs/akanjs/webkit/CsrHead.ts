import { csrLocation, type Location, RouteDefinition, type RouteRender, Translator } from "akanjs/client";
import { Logger } from "akanjs/common";
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { PageArrival } from "../client/pageArrival";
import { sessionIdentity } from "../client/sessionIdentity";
import { CsrDeparture } from "./CsrDeparture";
import { CsrRefresh } from "./csrRefresh";
import { CsrServer } from "./CsrServer";

type TagElement = ReactElement<{ children?: ReactNode }>;

//? Not through `RouteHead`: the rest of its merge would be in every phone app's bundle for this one tag.
const titlesIn = (head: ReactNode): TagElement[] =>
  Children.toArray(head).flatMap((tag) => {
    if (!isValidElement(tag)) return [];
    if (tag.type === Fragment) return titlesIn((tag as TagElement).props.children);
    return tag.type === "title" ? [tag as TagElement] : [];
  });

interface AskedTitle {
  title: Promise<string | undefined>;
  epoch: number;
  renderPage: RouteRender;
  /** Whether a page in front has had this answer. */
  isShown: boolean;
  hasFailed: boolean;
}

/** Titles the document as the page in front names itself: by the deepest `.head()` of its layouts and its own. */
export class CsrHead {
  static readonly #keptTitles = 64;
  static readonly #asked = new Map<string, AskedTitle>();
  static #written: string | null = null;
  static #standing = "";
  static #front: { id: string } | null = null;
  static #named: { address: string; title: string } | null = null;

  /** Takes the document as it came, before the first page draws; one never handed over here keeps its title. */
  static begin() {
    const { title } = document;
    PageArrival.watch();
    CsrHead.#asked.clear();
    CsrHead.#written = title;
    CsrHead.#standing = process.env.AKAN_PUBLIC_APP_NAME ?? title;
    //? The build writes the app's name there, so another is the one `setCsrHead` gave this address.
    CsrHead.#named = title === CsrHead.#standing ? null : { address: CsrHead.#addressOf(csrLocation.href), title };
  }

  /** Asks the heads of a page as its render starts: the client sends a query once that both read while it is out. */
  static ask(location: Location, renderPath: string | undefined) {
    if (CsrHead.#written === null) return;
    const id = CsrRefresh.idOf(location);
    const title = CsrHead.#titleOf(location, renderPath, false);
    if (CsrHead.#front?.id === id) CsrHead.#show(id, title);
  }

  /** Titles the document for the page drawn in front once its heads have answered; the call it returns gives that up. */
  static follow(location: Location, renderPath: string | undefined): () => void {
    if (CsrHead.#written === null) return () => undefined;
    PageArrival.arrive(location.pathname, location.entryId);
    const id = CsrRefresh.idOf(location);
    CsrHead.#show(id, CsrHead.#titleOf(location, renderPath, true));
    return () => {
      if (CsrHead.#front?.id === id) CsrHead.#front = null;
    };
  }

  static #show(id: string, title: Promise<string | undefined>) {
    const front = { id };
    CsrHead.#front = front;
    void title.then((text) => {
      if (CsrHead.#front !== front) return;
      CsrHead.#write(text);
      PageArrival.say();
    });
  }

  static async #titleOf(
    location: Location,
    renderPath: string | undefined,
    isShown: boolean,
  ): Promise<string | undefined> {
    const { entryId, href, pathname, params, searchParams } = location;
    const { renderPage } = location.pathRoute;
    if (CsrHead.#named?.address === CsrHead.#addressOf(href)) return CsrHead.#named.title;
    const args = RouteDefinition.renderArgsKey(renderPage.render, { params, searchParams }, { isPage: true });
    //? A head may read what one account or one server alone holds, and an entry outlives both.
    const key = [entryId, pathname, args, sessionIdentity(), CsrServer.active].join(" ");
    const kept = CsrHead.#asked.get(key);
    const { epoch, locationId } = CsrRefresh.current();
    const isRefreshed = locationId === CsrRefresh.idOf(location) && kept?.epoch !== epoch;
    //? What failed beside the render is the page's answer for this visit; the next visit or run asks again.
    const isSpent = kept?.hasFailed && (kept.isShown || !isShown);
    if (kept && kept.renderPage === renderPage && !isRefreshed && !isSpent) {
      kept.isShown ||= isShown;
      return await kept.title;
    }
    const asked: AskedTitle = { title: Promise.resolve(""), epoch, renderPage, isShown, hasFailed: false };
    asked.title = CsrHead.#resolve(location, renderPath, () => {
      asked.hasFailed = true;
    });
    CsrHead.#asked.delete(key);
    CsrHead.#asked.set(key, asked);
    for (const oldest of CsrHead.#asked.keys()) {
      if (CsrHead.#asked.size <= CsrHead.#keptTitles) break;
      CsrHead.#asked.delete(oldest);
    }
    return await asked.title;
  }

  static async #resolve(
    { entryId, params, searchParams, pathRoute }: Location,
    renderPath: string | undefined,
    onFailure: () => void,
  ): Promise<string | undefined> {
    const { path, renderRootLayouts, renderLayouts, renderPage } = pathRoute;
    const headOf = async ({ resolveHead }: RouteRender) => {
      try {
        return await resolveHead?.({ params, searchParams });
      } catch (error) {
        onFailure();
        Logger.warn(`a .head() of ${path} failed, so the page has the title of the level above: ${String(error)}`);
        return undefined;
      }
    };
    const heads = await CsrDeparture.runOf(entryId, true).call(() =>
      Translator.renderAt(renderPath, () =>
        Promise.all([...renderRootLayouts, ...renderLayouts, renderPage].map(headOf)),
      ),
    );
    const title = heads.flatMap((head) => titlesIn(head as ReactNode)).at(-1);
    return Children.toArray(title?.props.children)
      .filter((child) => typeof child !== "object")
      .join("");
  }

  static #write(title: string | undefined) {
    //? The app wrote one itself, as it had to before heads were read here: that one stands until the app takes it away.
    if (document.title !== CsrHead.#written) return;
    document.title = title || CsrHead.#standing;
    CsrHead.#written = document.title;
  }

  static #addressOf(href: string) {
    return csrLocation.strip(href).split("#")[0];
  }
}
