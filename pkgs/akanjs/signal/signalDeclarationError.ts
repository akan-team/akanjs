import { AkanError } from "akanjs/base";

export type SignalDeclarationErrorCode =
  | "handlerAlreadySet"
  | "nullableLastArg"
  | "liveAlreadySet"
  | "invalidArgType"
  | "invalidArgOption"
  | "invalidConcurrency"
  | "invalidErrors"
  | "invalidStream"
  | "baseMismatch"
  | "missingModel"
  | "missingSlice";

export class SignalDeclarationError extends AkanError<SignalDeclarationErrorCode> {}
