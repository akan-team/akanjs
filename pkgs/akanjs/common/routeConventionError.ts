import { AkanError } from "akanjs/base";

export type RouteConventionErrorCode =
  | "invalidPageSource"
  | "invalidRouteKey"
  | "routeOutsideSubRoutes"
  | "implicitLocaleSegment"
  | "unsupportedReservedFile"
  | "routeConflict"
  | "unsupportedCatchAll"
  | "invalidDynamicSegment";

export class RouteConventionError extends AkanError<RouteConventionErrorCode> {}
