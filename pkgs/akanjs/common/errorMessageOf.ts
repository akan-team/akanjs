import { isRecord } from "./isRecord";

/** The text of anything thrown: an error, an error of another realm, a string, or a rejection that names no reason. */
export const errorMessageOf = (error: unknown): string =>
  isRecord(error) && typeof error.message === "string" ? error.message : String(error);
