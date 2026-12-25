import { AkanError } from "akanjs/base";

export type WebkitErrorCode =
  | "invalidRouteModule"
  | "routeNotFound"
  | "noRootRoute"
  | "noRootLayout"
  | "noRootElement"
  | "invalidPath"
  | "guardNotBuilt"
  | "redirectCircle"
  | "invalidAppModule"
  | "invalidToolCall"
  | "appNotStarted"
  | "hostTimeout"
  | "hostDeclined"
  | "hostFailed"
  | "toolFailed"
  | "downloadUnsupported"
  | "purchaseNotConfigured"
  | "passkeyHeldHere"
  | "passkeyFailed";

export class WebkitError extends AkanError<WebkitErrorCode> {}
