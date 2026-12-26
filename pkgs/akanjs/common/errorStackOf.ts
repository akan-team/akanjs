import { errorMessageOf } from "./errorMessageOf";

/** Where something was thrown, under what it says: Firefox and Safari leave the name and the message out of `stack`. */
export const errorStackOf = (error: unknown): string => {
  if (!(error instanceof Error)) return errorMessageOf(error);
  if (!error.stack) return String(error);
  return error.stack.includes(`: ${error.message}`) ? error.stack : `${String(error)}\n${error.stack}`;
};
