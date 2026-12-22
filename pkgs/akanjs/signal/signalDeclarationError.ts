import { AkanError } from "akanjs/base";

export type SignalDeclarationErrorCode =
  | "handlerAlreadySet"
  | "nullableLastArg"
  | "liveAlreadySet"
  | "invalidArgType"
  | "invalidErrors"
  | "invalidStream"
  | "baseMismatch"
  | "missingModel"
  | "missingSlice";

export class SignalDeclarationError extends AkanError<SignalDeclarationErrorCode> {}
