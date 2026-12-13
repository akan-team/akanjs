import { AkanError } from "akanjs/base";

export type CommonValueErrorCode =
  | "invalidJwt"
  | "invalidVersion"
  | "invalidLocaleConfig"
  | "roomKeyCycle"
  | "roomTooLong";

export class CommonValueError extends AkanError<CommonValueErrorCode> {}
