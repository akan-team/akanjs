import { AkanError } from "akanjs/base";

export type ClientRouteErrorCode =
  | "invalidRouteModule"
  | "invalidPageConfig"
  | "invalidRouteChain"
  | "invalidPageApp"
  | "invalidPagePrompt";

export class ClientRouteError extends AkanError<ClientRouteErrorCode> {}
