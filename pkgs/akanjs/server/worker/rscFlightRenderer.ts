import { hasErrKey, type Logger } from "akanjs/common";
import type { ReactNode } from "react";
import { SignalFailure } from "../../signal/SignalFailure";
import { reportedTraceOf } from "../../signal/trace";
import type { ClientManifest } from "../artifact";
import { isDevBuild } from "../routing/devBuild";
import { ForwardedError } from "../shared/forwardedError";
import type { RscTraceMetadata } from "../shared/ssrTypes";
import { UnreadyAnswer } from "../shared/unready";
import { RouteElementComposer } from "./routeElementComposer";
import { type FlightRenderOptions, type FlightRenderResult, RscFlightStream } from "./rscFlightStream";
import { isAkanNotFoundError, isAkanRedirectError } from "./rscRenderControl";

export class RscFlightRenderer {
  readonly #logger: Logger;
  readonly #send: (message: unknown) => void;
  readonly #activeRenderReaders = new Map<string, ReadableStreamDefaultReader<Uint8Array>>();
  readonly #inFlightRenders = new Map<string, { cancelled: boolean }>();
  readonly #forwarded = new WeakSet<object>();

  constructor(logger: Logger, send: (message: unknown) => void) {
    this.#logger = logger;
    this.#send = send;
  }

  renderFlightElement(
    element: ReactNode,
    clientManifest: ClientManifest,
    options: FlightRenderOptions = {},
  ): Promise<FlightRenderResult> {
    const stream = new RscFlightStream(
      {
        logger: this.#logger,
        send: this.#send,
        isCancelled: (requestId) => this.isCancelled(requestId),
        track: (requestId, reader) => this.#activeRenderReaders.set(requestId, reader),
        untrack: (requestId) => this.#activeRenderReaders.delete(requestId),
        reportRenderError: (error, trace) => this.#reportRenderError(error, trace),
      },
      options,
    );
    return stream.render(element, clientManifest);
  }

  get inFlightCount(): number {
    return this.#inFlightRenders.size;
  }

  begin(requestId: string): void {
    this.#inFlightRenders.set(requestId, { cancelled: false });
  }

  isCancelled(requestId: string): boolean {
    return !!this.#inFlightRenders.get(requestId)?.cancelled;
  }

  handleCancel(requestId: string): void {
    const render = this.#inFlightRenders.get(requestId);
    if (!render) return;
    render.cancelled = true;
    const reader = this.#activeRenderReaders.get(requestId);
    if (!reader) return;
    void reader.cancel().catch(() => {
      // Best-effort: the render loop also checks `#inFlightRenders` before sending more chunks.
    });
  }

  release(requestId: string): void {
    this.#activeRenderReaders.delete(requestId);
    this.#inFlightRenders.delete(requestId);
  }

  /** Whether it was a failure: a redirect, a not-found or an abort nobody waited for is none. */
  reportUnhandledRejection(reason: unknown): boolean {
    if (isAkanRedirectError(reason) || isAkanNotFoundError(reason)) return false;
    const description = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
    if (RscFlightRenderer.#isExpectedRequestAbort(reason)) {
      this.#logger.debug(`[rsc] unhandled rejection of an aborted request: ${description}`);
      return false;
    }
    this.#logger.error(`[rsc] unhandled rejection: ${description}`);
    this.#forward(reason, null, null);
    return true;
  }

  // Past the first Flight chunk only a late redirect reaches the host, so this log is the only record of the failure.
  //? Security: React sends the returned digest to the browser, and a thrown message can quote a statement's row data.
  #reportRenderError(error: unknown, trace?: RscTraceMetadata): string {
    const pathname = trace?.pathname;
    const message = error instanceof Error ? error.message : String(error);
    const opaque = !isDevBuild();
    const isTold = opaque && !!UnreadyAnswer.of(error);
    const description = error instanceof Error && !isTold ? (error.stack ?? message) : message;
    const digest = opaque ? crypto.randomUUID().slice(0, 8) : message || "AKAN_RENDER_ERROR";
    const scope = `${pathname ? ` path=${pathname}` : ""}${opaque ? ` digest=${digest}` : ""}`;
    if (RscFlightRenderer.#isExpectedRequestAbort(error)) {
      this.#logger.debug(`[rsc] render aborted${scope}: ${description}`);
      return digest;
    }
    if (RouteElementComposer.streamed(error) && RscFlightRenderer.#isRefusal(error)) {
      this.#logger.warn(`[rsc] read refused${scope}: ${description}`);
      return digest;
    }
    this.#logger.error(`[rsc] render failed${scope}: ${description}`);
    this.#forward(error, digest, trace?.routeId ?? null);
    return digest;
  }

  //? The worker loads no `option.ts`, so the app's reporter runs in the host, which rebuilds the error from this.
  #forward(error: unknown, digest: string | null, routeId: string | null) {
    if (typeof error === "object" && error !== null) {
      if (this.#forwarded.has(error)) return;
      this.#forwarded.add(error);
    }
    const { traceId } = reportedTraceOf();
    this.#send({ type: "render-error", error: ForwardedError.serialize(error), digest, routeId, traceId });
  }

  //? A read that ran out of time is a 408 of this side's own, and a proxy's page in place of an answer has its status.
  static #isRefusal(error: unknown): boolean {
    return (
      SignalFailure.statusOf(error) < 500 &&
      !hasErrKey(error, ["base.error.gatewayTimeout", "base.error.unexpectedResponse"])
    );
  }

  static #isExpectedRequestAbort(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    return (
      error.name === "AbortError" ||
      error.message === "Connection closed." ||
      error.message.includes("The connection was closed")
    );
  }
}
