import { AkanError } from "akanjs/base";
import type { Logger } from "akanjs/common";
import { unknownAddress } from "../../common/clientAddress";
import { CallerHops } from "../../signal/callerHops";
import { RequestTrace } from "../../signal/requestTrace";
import type { ClientManifest } from "../artifact";
import type { RscRenderOptions, RscRenderTrace } from "../shared/ssrTypes";
import { createRscHostRenderStream, type RscPending, type RscRenderResult } from "./rscHostRenderStream";
import type { RscProcess, RscWorkerErrorCode, RscWorkerProcess } from "./rscWorkerProcess";

interface RscCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

interface RscQueuedSend {
  requestId: string;
  send: () => void;
}

export class RscHostRequests {
  readonly pending = new Map<string, RscPending>();
  readonly calls = new Map<string, RscCall>();
  /** Told each time a worker is done with a request it was sent. */
  onReleased: ((proc: RscProcess) => void) | null = null;
  /** Told before each request a worker is sent. */
  onSending: ((proc: RscProcess) => void) | null = null;
  /** Told each request a worker was sent: a page by its path, any other by its message type. */
  onSent: ((requestId: string, name: string) => void) | null = null;
  readonly #holders = new Map<string, RscProcess>();
  #queuedSends: RscQueuedSend[] = [];
  #hostPendingChunkOverflowCount = 0;
  #lastUsedAtMono = performance.now();
  #sentManifest: { proc: RscProcess; manifest: ClientManifest; revision: number } | null = null;
  readonly #worker: RscWorkerProcess;
  readonly #logger: Logger;

  constructor(worker: RscWorkerProcess, logger: Logger) {
    this.#worker = worker;
    this.#logger = logger;
  }

  get queuedSends(): readonly RscQueuedSend[] {
    return this.#queuedSends;
  }

  get busy(): boolean {
    return this.pending.size > 0 || this.calls.size > 0 || this.#queuedSends.length > 0;
  }

  get lastUsedAtMono() {
    return this.#lastUsedAtMono;
  }

  /** The worker a request was sent to; none while it is queued. */
  holderOf(requestId: string): RscProcess | undefined {
    return this.#holders.get(requestId);
  }

  holds(proc: RscProcess): boolean {
    for (const holder of this.#holders.values()) if (holder === proc) return true;
    return false;
  }

  #hold(requestId: string, proc: RscProcess, name: string): void {
    this.#holders.set(requestId, proc);
    this.onSent?.(requestId, name);
  }

  #release(requestId: string): void {
    const holder = this.#holders.get(requestId);
    this.#holders.delete(requestId);
    this.touch();
    if (holder) this.onReleased?.(holder);
  }

  touch(): void {
    this.#lastUsedAtMono = performance.now();
  }

  get hostPendingChunkOverflowCount() {
    return this.#hostPendingChunkOverflowCount;
  }

  render(req: Request, options: RscRenderOptions): Promise<RscRenderResult> {
    const requestId = crypto.randomUUID();
    //? Read here, in the request's own turn: a render queued behind a starting worker is sent from another one.
    const trace = RscHostRequests.#traceOf(RequestTrace.current());
    return createRscHostRenderStream({
      setPending: (pending) => this.pending.set(requestId, pending),
      deletePending: () => this.pending.delete(requestId),
      sendRenderOrQueue: () => this.#sendRenderOrQueue(requestId, req, options, trace),
      cancelRender: () => this.#cancelRender(requestId),
      signal: options.signal,
      onPendingChunkOverflow: () => {
        this.#hostPendingChunkOverflowCount += 1;
      },
    });
  }

  call<T>(message: (requestId: string) => { type: string }): Promise<T> {
    const requestId = crypto.randomUUID();
    return new Promise<T>((resolve, reject) => {
      this.calls.set(requestId, { resolve: resolve as (value: unknown) => void, reject });
      this.#sendOrQueue(
        requestId,
        (proc) => {
          if (!this.calls.has(requestId)) return;
          const sent = message(requestId);
          proc.send(sent);
          this.#hold(requestId, proc, sent.type);
        },
        (reason) => this.settleCall(requestId, (call) => call.reject(new AkanError("rscWorkerStopped", reason))),
      );
    });
  }

  //? The channel to a worker that ends closes some milliseconds before its exit is heard of. What meets it closed was
  //? never sent, so it waits for the next worker; once, or a worker that ends each time would keep it for ever.
  #sendOrQueue(requestId: string, send: (proc: RscProcess) => void, fail: (reason: string) => void): void {
    let mayWait = true;
    const attempt = () => {
      const { proc } = this.#worker;
      this.onSending?.(proc);
      try {
        send(proc);
      } catch (err) {
        if (!mayWait || !RscHostRequests.#isChannelClosed(err)) {
          fail(`rsc worker send failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        mayWait = false;
        this.#worker.ended(proc);
        this.#queuedSends.push({ requestId, send: attempt });
      }
    };
    this.#worker.wake();
    if (this.#worker.status === "ready") attempt();
    else if (this.#worker.status === "stopped") fail("rsc worker is stopped");
    else this.#queuedSends.push({ requestId, send: attempt });
  }

  static #isChannelClosed(err: unknown): boolean {
    return err instanceof Error && "code" in err && err.code === "ERR_IPC_CHANNEL_CLOSED";
  }

  settleCall(requestId: string, fn: (call: RscCall) => void): boolean {
    const call = this.calls.get(requestId);
    if (!call) return false;
    this.calls.delete(requestId);
    fn(call);
    this.#release(requestId);
    return true;
  }

  resolvePending(requestId: string, fn: (p: RscPending) => void): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    fn(p);
    this.pending.delete(requestId);
    this.#release(requestId);
  }

  static workerHeaders(req: Request, clientIp: string | null | undefined): Record<string, string> {
    const headers: Record<string, string> = {};
    req.headers.forEach((value, key) => {
      headers[key] = value;
    });
    // Security: the worker's fetch hands `x-real-ip` to a loopback that trusts it, so a browser's own one never passes,
    // and a visitor nobody can name is said to be one: with nothing said, the page's calls would name loopback.
    delete headers["x-real-ip"];
    if (clientIp !== undefined) headers["x-real-ip"] = clientIp ?? unknownAddress;
    headers[CallerHops.header] = CallerHops.sealed(CallerHops.of(req));
    return headers;
  }

  static #traceOf(request: RequestTrace | undefined): RscRenderTrace {
    if (!request) return {};
    return { traceparent: request.traceparent, ...(request.link ? { traceLink: request.link } : {}) };
  }

  #sendRenderOrQueue(
    requestId: string,
    req: Request,
    { clientManifest, clientIp, prefetch, encoding }: RscRenderOptions,
    trace: RscRenderTrace,
  ): void {
    const send = (proc: RscProcess) => {
      if (!this.pending.has(requestId)) return;
      const headers = RscHostRequests.workerHeaders(req, clientIp);
      const { url, method } = req;
      const named = clientManifest ? this.#revisionOf(proc, clientManifest) : null;
      proc.send({
        type: "render",
        requestId,
        url,
        method,
        headers,
        manifestRevision: named?.revision,
        clientManifest: named?.held ? undefined : clientManifest,
        prefetch,
        encoding,
        ...trace,
      });
      this.#hold(requestId, proc, new URL(url).pathname);
      if (clientManifest && named && !named.held)
        this.#sentManifest = { proc, manifest: clientManifest, revision: named.revision };
    };
    this.#sendOrQueue(requestId, send, (reason) =>
      this.resolvePending(requestId, (p) => p.onError(reason, "rscWorkerStopped")),
    );
  }

  //? Compared by identity: the route context hands out one copy per route-cache revision and never writes to it.
  #revisionOf(proc: RscProcess, manifest: ClientManifest): { revision: number; held: boolean } {
    const sent = this.#sentManifest;
    if (sent?.proc === proc && sent.manifest === manifest) return { revision: sent.revision, held: true };
    return { revision: (sent?.revision ?? 0) + 1, held: false };
  }

  //? The worker refused a revision: whatever it holds, the next render brings the manifest rather than fail the same way.
  forgetManifest(): void {
    this.#sentManifest = null;
  }

  #cancelRender(requestId: string): void {
    try {
      this.#holders.get(requestId)?.send({ type: "cancel", requestId });
    } catch {
      // A worker that died before this send is cleaned up by its exit path.
    }
    this.#release(requestId);
  }

  flushQueuedSends(): void {
    const queue = this.#queuedSends;
    this.#queuedSends = [];
    for (const { send } of queue) {
      try {
        send();
      } catch (err) {
        this.#logger.error(`[rsc] queued send failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  failRequests(err: AkanError<RscWorkerErrorCode>, which: (requestId: string) => boolean = () => true): void {
    for (const [requestId, pending] of this.pending) {
      if (!which(requestId)) continue;
      this.pending.delete(requestId);
      this.#holders.delete(requestId);
      pending.onError(err.message, err.code);
    }
    for (const [requestId, call] of this.calls) {
      if (!which(requestId)) continue;
      this.calls.delete(requestId);
      this.#holders.delete(requestId);
      call.reject(err);
    }
    this.#queuedSends = this.#queuedSends.filter((entry) => !which(entry.requestId));
  }
}
