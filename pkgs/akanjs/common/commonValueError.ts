import { AkanError } from "../base/akanError";

export type CommonValueErrorCode =
  | "invalidJwt"
  | "invalidVersion"
  | "invalidLocaleConfig"
  | "roomKeyCycle"
  | "roomTooLong";

export class CommonValueError extends AkanError<CommonValueErrorCode> {}
