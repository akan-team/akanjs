import { AkanError } from "akanjs/base";

export type DocumentQueryErrorCode = "invalidQuery" | "unevaluableQuery" | "loaderBatchMismatch";

export class DocumentQueryError extends AkanError<DocumentQueryErrorCode> {}
