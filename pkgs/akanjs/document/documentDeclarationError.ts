import { AkanError } from "akanjs/base";

export type DocumentDeclarationErrorCode =
  | "handlerAlreadySet"
  | "nullableLastArg"
  | "untypedFilterArg"
  | "filterShadowsCrud"
  | "notRegistered";

export class DocumentDeclarationError extends AkanError<DocumentDeclarationErrorCode> {}
