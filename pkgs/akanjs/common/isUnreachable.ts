import { hasErrKey } from "./hasErrKey";

const unreachedKeys = [
  "base.error.serverUnreachable",
  "base.error.serverUnavailable",
  "base.error.gatewayTimeout",
  "base.error.tooManyRequests",
  "base.error.unexpectedResponse",
] as const;

/**
 * Whether a call failed with nothing learned from the app: no connection, a server restarting, too slow or limiting, or
 * a proxy's page in its place. What a screen already shows still stands, and the same read may answer later.
 */
export const isUnreachable = (error: unknown): boolean => hasErrKey(error, unreachedKeys);
