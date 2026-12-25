import { AkanError } from "akanjs/base";

export type ClientRuntimeErrorCode =
  | "runtimeNotRegistered"
  | "routerNotInitialized"
  | "deviceNotLoaded"
  | "clientOnly"
  | "offsiteRefused"
  | "dictionaryNotFound"
  | "dictionaryLate"
  | "nonErrorRefusal"
  | "scriptNotLoaded";

export class ClientRuntimeError extends AkanError<ClientRuntimeErrorCode> {}
