import { AkanError } from "../../base/akanError";

export type LogControlErrorCode = "socketInUse" | "socketClosed" | "unexpectedReply" | "requestFailed";

export class LogControlError extends AkanError<LogControlErrorCode> {}
