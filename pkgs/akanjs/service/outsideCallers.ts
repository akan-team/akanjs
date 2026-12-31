import { AsyncLocalStorage } from "node:async_hooks";

/** Runs what a caller only sets going, such as a schedule or a job, in none of its contexts: no transaction, no request. */
export const outsideCallers = AsyncLocalStorage.snapshot();
