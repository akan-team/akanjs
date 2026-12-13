import { AkanError } from "akanjs/base";

export type FetchClientErrorCode =
  | "notRegistered"
  | "unsupportedEndpoint"
  | "uploadUnavailable"
  | "undeclaredNull"
  | "requiredArgument";

export class FetchClientError extends AkanError<FetchClientErrorCode> {}
