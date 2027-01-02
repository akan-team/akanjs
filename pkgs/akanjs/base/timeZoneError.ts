import { AkanError } from "./akanError";

export type TimeZoneErrorCode = "unknownTimeZone" | "invalidDate" | "invalidTime";

export class TimeZoneError extends AkanError<TimeZoneErrorCode> {}
