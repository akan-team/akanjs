import { AkanError } from "../../base/akanError";

export class RscRedirectNavigationStarted extends AkanError<"rscRedirectStarted"> {
  constructor(readonly location: string) {
    super("rscRedirectStarted", "[rscClient] RSC redirect navigation started", { statusCode: 303 });
    this.name = "RscRedirectNavigationStarted";
  }
}

// Thrown, never turned into a document navigation, which would trade a working page (and an in-page agent's session)
// for a 404. Matched by `name`, not instanceof: the RSC client is inlined into more than one browser bundle.
export class RscRouteNotFound extends AkanError<"routeNotFound"> {
  constructor(readonly href: string) {
    super("routeNotFound", `[rscClient] no route at ${href}`, { statusCode: 404 });
    this.name = "RscRouteNotFound";
  }
}
