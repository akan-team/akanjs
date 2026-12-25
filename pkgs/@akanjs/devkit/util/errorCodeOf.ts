import { isRecord } from "akanjs/common";

/** The `code` a failed system call carries (`ENOENT`, `EPERM`), of a value whose type a `catch` does not know. */
export const errorCodeOf = (error: unknown): string | undefined =>
  isRecord(error) && typeof error.code === "string" ? error.code : undefined;
