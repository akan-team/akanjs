import type { Location } from "akanjs/client";
import { StaleReads } from "../fetch/staleReads";
import { CsrGuards } from "./CsrGuards";

export type CsrRefreshScope = "all" | "page";

interface CsrRefreshRequest {
  epoch: number;
  locationId: string | null;
  scope: CsrRefreshScope;
}

export class CsrRefresh {
  static #request: CsrRefreshRequest = { epoch: 0, locationId: null, scope: "all" };
  static readonly #listeners = new Set<() => void>();

  static idOf({ entryId, href }: Pick<Location, "entryId" | "href">): string {
    return `${entryId ?? ""} ${href}`;
  }

  //? A server render runs a route's guards again, so a refresh drops the verdict its layers drew under.
  static request(location: Location, scope: CsrRefreshScope = "all") {
    //? A page asked to draw again alone keeps its guards' verdict: they read the session, which the page's data leaves be.
    if (scope === "all" && CsrGuards.declared(location)) CsrGuards.expire(location);
    //? Whatever its scope, a refresh asks for what the server holds now, not an answer a query kept (`reuseMs`).
    StaleReads.mark();
    CsrRefresh.#request = { epoch: CsrRefresh.#request.epoch + 1, locationId: CsrRefresh.idOf(location), scope };
    for (const listener of CsrRefresh.#listeners) listener();
  }

  static subscribe(listener: () => void): () => void {
    CsrRefresh.#listeners.add(listener);
    return () => {
      CsrRefresh.#listeners.delete(listener);
    };
  }

  static current(): CsrRefreshRequest {
    return CsrRefresh.#request;
  }
}
