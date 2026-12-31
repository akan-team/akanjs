import { AsyncLocalStorage } from "node:async_hooks";
import { AkanError } from "akanjs/base";
import type { Logger } from "akanjs/common";
import { ErrorReporting } from "../../signal/errorReporting";
import { reportedTraceOf } from "../../signal/trace";
import { ProcessExit } from "./processExit";

export class ShutdownManager {
  //? Bun runs a handler in the async context of what raised it: a start step's, where a stop would not wait, or that of
  //? a transaction, which is undone by then and would refuse what an `onDestroy` stores.
  static readonly #outsideCallers = AsyncLocalStorage.snapshot();

  static register(logger: Logger, onShutdown: (signal?: NodeJS.Signals) => Promise<void>): void {
    const shutdown = (signal?: NodeJS.Signals) => ShutdownManager.#outsideCallers(() => onShutdown(signal));
    const signals: NodeJS.Signals[] = ["SIGTERM", "SIGINT"];

    for (const signal of signals) {
      process.on(signal, async () => {
        logger.debug(`Received ${signal}, starting graceful shutdown...`);
        try {
          await shutdown(signal);
          ProcessExit.with(0);
        } catch (error) {
          logger.error(`Failed to shutdown gracefully: ${error instanceof Error ? error.message : String(error)}`);
          ProcessExit.with(1);
        }
      });
    }

    process.on("uncaughtException", async (error) => {
      logger.error(`Uncaught exception: ${ShutdownManager.#formatError(error)}`);
      ErrorReporting.report(error, { source: "process", ...reportedTraceOf() });
      await shutdown().catch(() => undefined);
      await ErrorReporting.flush();
      ProcessExit.with(1);
    });

    process.on("unhandledRejection", async (reason) => {
      logger.error(`Unhandled rejection: ${ShutdownManager.#formatError(reason)}`);
      ErrorReporting.report(reason, { source: "process", ...reportedTraceOf() });
      if (!ShutdownManager.#isFatal(reason)) return;
      await shutdown().catch(() => undefined);
      await ErrorReporting.flush();
      ProcessExit.with(1);
    });
  }

  // Not fatal by default: React SSR rejects an unheld `stream.allReady` post-shell, and exiting drops every request.
  static #isFatal(reason: unknown): boolean {
    //? Work that a transaction left behind when it was undone, which stored nothing and holds nothing.
    if (AkanError.is(reason, "transactionUndone")) return false;
    const flag = process.env.AKAN_FATAL_UNHANDLED_REJECTION;
    return flag === "1" || flag === "true";
  }

  static #formatError(error: unknown): string {
    return error instanceof Error ? (error.stack ?? error.message) : String(error);
  }
}
