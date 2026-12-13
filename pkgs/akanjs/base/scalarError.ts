import { AkanError } from "./akanError";

export type ScalarErrorCode = "scalarNotFound" | "missingValue" | "invalidValue";

export class ScalarError extends AkanError<ScalarErrorCode> {}
