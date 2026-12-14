import { AkanError } from "akanjs/base";

export type ClientRuntimeErrorCode =
  | "runtimeNotRegistered"
  | "routerNotInitialized"
  | "deviceNotLoaded"
  | "clientOnly"
  | "offsiteRefused"
  | "dictionaryNotFound"
  | "dictionaryLate"
  | "nonErrorRefusal";

export class ClientRuntimeError extends AkanError<ClientRuntimeErrorCode> {}
