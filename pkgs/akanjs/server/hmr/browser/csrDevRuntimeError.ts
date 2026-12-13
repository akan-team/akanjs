import { AkanError } from "../../../base/akanError";

export type CsrDevRuntimeErrorCode = "moduleMissing" | "helpersMissing" | "entryMissing" | "acceptBeforeLoad";

//? A moduleMissing is what a save can fix even inside node_modules: a factory the tab lacks, because it booted from the
//? vendor file of the build before the one that added the package.
export class CsrDevRuntimeError extends AkanError<CsrDevRuntimeErrorCode> {}
