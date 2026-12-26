import { createHash } from "node:crypto";

/** The source a script policy lets an inline script run by. A browser hashes the text the parser kept, in which CRLF and a lone CR have become LF. */
export const scriptHash = (text: string): string =>
  `'sha256-${createHash("sha256").update(text.replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`;
