import type { AuthScope, TokenPayload } from "./tokenRefresh.type";

export const hasScope = (payload: TokenPayload, scope: AuthScope) => {
  return scope === "user" ? !!payload.self : !!payload.me;
};

const firstRetryDelayMs = 3 * 1000;
const retryDelayMs = 30 * 1000;
const maxRetryDelayMs = 10 * 60 * 1000;

//? Past `browserRefreshGraceMs` (10 s) the retry of a refresh whose answer was lost reads as reuse, ending every session.
export const retryDelayOf = (failures: number) =>
  failures <= 1 ? firstRetryDelayMs : Math.min(retryDelayMs * 2 ** (failures - 2), maxRetryDelayMs);
