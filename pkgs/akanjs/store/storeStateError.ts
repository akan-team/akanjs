import { AkanError } from "akanjs/base";

export type StoreStateErrorCode = "invalidStateValue" | "fieldNotReady" | "derivedStateWrite";

export class StoreStateError extends AkanError<StoreStateErrorCode> {}
