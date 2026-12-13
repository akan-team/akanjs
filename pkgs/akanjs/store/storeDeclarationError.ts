import { AkanError } from "akanjs/base";

export type StoreDeclarationErrorCode =
  | "stateFactoryRequired"
  | "invalidSilent"
  | "duplicateStateKey"
  | "notWritableState"
  | "notDerivedState"
  | "derivedKeyConflict"
  | "invalidDerivedState"
  | "invalidComputedDeps"
  | "invalidStateType"
  | "notRegistered";

export class StoreDeclarationError extends AkanError<StoreDeclarationErrorCode> {}
