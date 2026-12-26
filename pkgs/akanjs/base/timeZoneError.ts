import { AkanError } from "./akanError";

export type TimeZoneErrorCode = "unknownTimeZone" | "invalidDate";

export class TimeZoneError extends AkanError<TimeZoneErrorCode> {}
