import { AkanError } from "./akanError";

export type EnumLookupErrorCode = "emptyEnum" | "notInEnum" | "notInList" | "undefinedItem";

export class EnumLookupError extends AkanError<EnumLookupErrorCode> {}
