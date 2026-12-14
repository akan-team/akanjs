import { AkanError } from "akanjs/base";

export type WebkitErrorCode =
  | "invalidRouteModule"
  | "routeNotFound"
  | "noRootRoute"
  | "noRootLayout"
  | "noRootElement"
  | "invalidPath"
  | "guardNotBuilt"
  | "invalidAppModule"
  | "invalidToolCall"
  | "appNotStarted"
  | "hostTimeout"
  | "hostDeclined"
  | "hostFailed"
  | "toolFailed"
  | "downloadUnsupported"
  | "purchaseNotConfigured";

export class WebkitError extends AkanError<WebkitErrorCode> {}
