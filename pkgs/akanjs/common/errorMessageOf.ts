import { isRecord } from "./isRecord";

/** The text of anything thrown: an error, an error of another realm, a string, or a rejection that names no reason. */
export const errorMessageOf = (error: unknown): string => {
  if (!isRecord(error) || typeof error.message !== "string") return String(error);
  //? A name with several addresses, none of which answers, is told as an `AggregateError` without a message.
  if (error.message || !Array.isArray(error.errors)) return error.message;
  return [...new Set(error.errors.map((each) => errorMessageOf(each)))].join(", ");
};
