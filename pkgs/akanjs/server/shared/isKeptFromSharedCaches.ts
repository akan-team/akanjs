/** Whether no cache between the server and its visitor may hand the answer on unasked. */
export const isKeptFromSharedCaches = (cacheControl: string | null): boolean =>
  /\b(?:no-store|no-cache|private)\b/i.test(cacheControl ?? "");
