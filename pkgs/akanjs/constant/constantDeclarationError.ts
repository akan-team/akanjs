import { AkanError } from "akanjs/base";

export type ConstantDeclarationErrorCode =
  | "invalidModelArgs"
  | "invalidModelType"
  | "unstorableField"
  | "mapWithoutOf"
  | "invalidCascade"
  | "invalidTextField"
  | "refNameClash"
  | "notRegistered";

export class ConstantDeclarationError extends AkanError<ConstantDeclarationErrorCode> {}
