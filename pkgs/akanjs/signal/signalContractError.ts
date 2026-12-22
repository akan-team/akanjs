import { AkanError } from "akanjs/base";

export type SignalContractErrorCode =
  | "undefinedReturn"
  | "bytesThroughAny"
  | "invalidStream"
  | "wrongTransport"
  | "notRegistered"
  | "noHandler";

export class SignalContractError extends AkanError<SignalContractErrorCode> {}
