//? A server from before attempts had an id forgives a second use for 10 seconds only (`browserRefreshGraceMs`), and a
//? team's own server updates later than the app: a retry after that reads as theft there.
const firstDelayMs = 2 * 1000;
const maxDelayMs = 10 * 60 * 1000;

export const refreshRetryDelayMs = (failures: number) => Math.min(firstDelayMs * 3 ** (failures - 1), maxDelayMs);
