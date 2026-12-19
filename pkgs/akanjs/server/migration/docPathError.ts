import { AkanError } from "akanjs/base";

export type DocPathErrorCode = "invalidPath" | "notAnObject" | "notAnIndex" | "unsetInArray" | "pathOverlap";

export class DocPathError extends AkanError<DocPathErrorCode> {}
