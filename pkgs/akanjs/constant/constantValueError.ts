import { AkanError } from "akanjs/base";

export type ConstantValueErrorCode = "invalidValue" | "missingValue" | "unserializableValue";

export class ConstantValueError extends AkanError<ConstantValueErrorCode> {}
