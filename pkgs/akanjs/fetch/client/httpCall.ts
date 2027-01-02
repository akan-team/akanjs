import { ByteStream } from "akanjs/base";
import { AbortSignals, type FetchPolicy } from "akanjs/common";
import type { HttpMutationMethod, SerializedEndpoint } from "akanjs/signal";
import { recordRequestQuery } from "../requestStorage";
import { budgetOf } from "./callBudget";
import type { CallHost } from "./callHost";
import { refuseInApp, refuseInRender } from "./callRefusals";
import { ChangedInput } from "./changedInput";
import { FetchClientError } from "./fetchClientError";
import type { FetchBridge, FetchHandler } from "./fetchClientTypes";
import { classifyArgs } from "./httpArgs";
import { HttpClient } from "./httpClient";
import type { OwnReadPolicy } from "./liveReads";
import { PageWrite } from "./pageWrite";
import { deepCopy, makeRequestQueryCacheKey } from "./requestScope";
import { makeArgSerializer, makeReturnParser, refusingUndeclaredNull } from "./signalCatalog";
import { assertStreamable } from "./streamCall";
import { type BridgedCall, ViewBridge } from "./viewBridge";

interface CallRequest {
  option: FetchPolicy | undefined;
  argMap: Map<string, unknown>;
  changed: ReturnType<typeof ChangedInput.of>;
  url: string;
}

export class HttpCall {
  readonly #serializerMap: ReturnType<typeof makeArgSerializer>;
  readonly #parseReturn: ReturnType<typeof makeReturnParser>;
  readonly #args: ReturnType<typeof classifyArgs>;
  readonly #streams: boolean;

  constructor(
    private readonly host: CallHost,
    private readonly key: string,
    private readonly endpoint: SerializedEndpoint,
    private readonly prefix?: string,
  ) {
    this.#serializerMap = makeArgSerializer(endpoint.args, host.ErrorCls);
    this.#parseReturn = refusingUndeclaredNull(key, endpoint, makeReturnParser(endpoint.returns));
    this.#args = classifyArgs(endpoint.args);
    this.#streams = endpoint.returns.refName === ByteStream.refName;
  }

  static urlOf(key: string, endpoint: SerializedEndpoint, prefix: string | undefined, argMap: Map<string, unknown>) {
    const { paramArgs, searchArgs } = classifyArgs(endpoint.args);
    const path = endpoint.path ?? HttpClient.makePath(key, paramArgs, prefix);
    return HttpClient.makeUrl(path, searchArgs, argMap);
  }

  get handler(): FetchHandler {
    switch (this.endpoint.type) {
      case "query":
        return (...argData) => (this.#streams ? this.#open(argData) : this.#query(argData));
      case "mutation":
        //? Refused as the call is made, not in its promise: a `void fetch.markRead(id)` in a load would drop it unseen.
        return (...argData) => {
          const option = argData[this.endpoint.args.length] as FetchPolicy | undefined;
          refuseInApp(this.key, this.host.ErrorCls);
          refuseInRender(this.key, option, this.host.ErrorCls);
          return this.host.inflight.writing(() => this.#mutate(argData), option?.keepsReads);
        };
      default:
        throw new FetchClientError("unsupportedEndpoint", `Unsupported endpoint type: ${this.endpoint.type}`);
    }
  }

  #requestOf(argData: unknown[]): CallRequest {
    const argLength = this.endpoint.args.length;
    const args = argData.slice(0, argLength);
    const option = argData[argLength] as FetchPolicy | undefined;
    const changed = ChangedInput.of(this.endpoint, option);
    const argMap = new Map(
      [...this.#serializerMap].map(([name, serializer], idx) => [
        name,
        changed?.serialize(name, args[idx]) ?? serializer(args[idx]),
      ]),
    );
    const url = HttpCall.urlOf(this.key, this.endpoint, this.prefix, argMap);
    return { option, argMap, changed, url: url + ((option as OwnReadPolicy | undefined)?.beside ?? "") };
  }

  async #open(argData: unknown[], method?: HttpMutationMethod) {
    const { key, endpoint, host } = this;
    const { option, argMap, url } = this.#requestOf(argData);
    assertStreamable(key, option, !!host.caller.bridgeOf(option?.origin));
    const body = method && HttpClient.makeBody(this.#args.bodyArgs, this.#args.uploadArgs, argMap);
    return await host.target.http.open(url, method && body ? { method, body } : null, {
      headers: host.caller.headersOf(option),
      baseUrl: host.target.baseUrlOf(endpoint, option?.origin),
      timeout: option?.timeout ?? endpoint.timeout,
      declaredTimeout: endpoint.timeout,
      retry: option?.retry,
      signal: option?.signal,
    });
  }

  async #query(argData: unknown[]) {
    const { key, endpoint, host } = this;
    const { option, argMap, url } = this.#requestOf(argData);
    const signal = option?.signal;
    if (signal?.aborted) throw HttpClient.abortErrorOf(signal, host.ErrorCls);
    const bridge = host.caller.bridgeOf(option?.origin);
    if (bridge) {
      const call = this.#viaBridge(bridge, { key, type: "query", endpoint, option, argMap, signal });
      return this.#parseReturn(await this.#untilAborted(call, signal), { crystalize: option?.crystalize ?? true });
    }
    const headers = host.caller.headersOf(option);
    const baseUrl = host.target.baseUrlOf(endpoint, option?.origin);
    const { timeout, retry } = budgetOf(
      { ...option, timeout: option?.timeout ?? endpoint.timeout },
      host.target.http.retry,
    );
    // An origin override targets another server, so it bypasses the request-query cache keyed by this origin.
    const requestQuery = (requestSignal?: AbortSignal) =>
      host.target.http.get(url, {
        headers,
        baseUrl,
        timeout,
        declaredTimeout: endpoint.timeout,
        retry,
        signal: requestSignal,
      });
    // A caller that did not start the request parses a copy: the memo hands one response to every caller in
    // the request, and a parsed model can hold references into it.
    const budget = { timeout: timeout ?? host.target.http.timeout, retry: retry ?? host.target.http.retry };
    const claim = baseUrl
      ? { value: requestQuery(signal), owned: true }
      : host.inflight.claimQuery(
          makeRequestQueryCacheKey(host.target.origin, url, headers, budget),
          requestQuery,
          signal,
        );
    recordRequestQuery({ key, args: Object.fromEntries(argMap), returns: endpoint.returns, value: claim.value });
    const response = await this.#untilAborted(claim.value, signal);
    const payload = claim.owned ? response : deepCopy(response);
    return this.#parseReturn(payload, { crystalize: option?.crystalize ?? true });
  }

  async #mutate(argData: unknown[]) {
    const { key, endpoint, host } = this;
    if (this.#streams) return await this.#open(argData, endpoint.method ?? "POST");
    const request = this.#requestOf(argData);
    const { option, argMap, url } = request;
    const to = `${key} ${option?.origin ?? host.target.origin} ${url}`;
    const isOfPage = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && !!option?.duringRender;
    //? A file says nothing of itself that could be compared.
    const isKept = isOfPage && !this.#args.uploadArgs.length;
    const response = await (isKept
      ? PageWrite.send({ to, args: argMap }, () => this.#send(request))
      : this.#send(request));
    return this.#parseReturn(response, { crystalize: option?.crystalize ?? true });
  }

  async #send({ option, argMap, changed, url }: CallRequest) {
    const { key, endpoint, host } = this;
    const bridge = host.caller.bridgeOf(option?.origin);
    if (bridge)
      return await this.#viaBridge(bridge, {
        ...{ key, type: "mutation", endpoint, option },
        argMap: changed?.narrowed(argMap) ?? argMap,
      });
    const whole = HttpClient.makeBody(this.#args.bodyArgs, this.#args.uploadArgs, argMap);
    const body = changed && !(whole instanceof FormData) ? changed.named(whole) : whole;
    const headers = host.caller.headersOf(option);
    const ended = globalThis.__AKAN_WRITE_SENT__?.(argMap);
    let isTaken = false;
    try {
      const response = await host.target.http.send(endpoint.method ?? "POST", url, body, {
        headers,
        baseUrl: host.target.baseUrlOf(endpoint, option?.origin),
        timeout: option?.timeout ?? endpoint.timeout,
        declaredTimeout: endpoint.timeout,
        retry: host.caller.isNamedBy(headers, option) ? option?.retry : false,
        idempotencyKey: option?.idempotencyKey,
        keepalive: option?.keepalive,
      });
      isTaken = true;
      return response;
    } finally {
      ended?.(isTaken);
    }
  }

  #viaBridge(bridge: FetchBridge, call: BridgedCall) {
    const { target, ErrorCls } = this.host;
    return ViewBridge.call(bridge, call, { timeout: target.http.timeout, ErrorCls });
  }

  #untilAborted<T>(promise: Promise<T>, signal?: AbortSignal) {
    return AbortSignals.race(promise, signal).catch((error: unknown) => {
      throw signal?.aborted ? HttpClient.abortErrorOf(signal, this.host.ErrorCls) : error;
    });
  }
}
