import { AkanError } from "../../../base/akanError";

export class SsrDevShimError extends AkanError<"ssrDevScriptLoadFailed" | "ssrDevRegistryMissing"> {}
