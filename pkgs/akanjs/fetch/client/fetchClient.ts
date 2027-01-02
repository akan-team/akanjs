import { getEnv } from "akanjs/base";
import { fileUploadContract, Logger, type RetryPolicy, sliceNames } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import type { DatabaseSignal, SerializedArg, SerializedEndpoint, SerializedSignal, ServiceSignal } from "akanjs/signal";
import "../agentTurn";
import type { FetchClientType, FetchSignalInput, MergeAllFetchTypes, SliceMeta } from "../fetchType";
import type { GetSliceMetaObjFromDatabaseSignals } from "../types";
import type { CallHost } from "./callHost";
import { refuseInApp, refuseInRender } from "./callRefusals";
import { ClientHandlers } from "./clientHandlers";
import { FetchCaller } from "./fetchCaller";
import { FetchClaims } from "./fetchClaims";
import type {
  ClientSignalMap,
  FetchBridge,
  FetchBridgeCall,
  FetchClaim,
  FetchHandler,
  FetchProxy,
  SharedClientState,
} from "./fetchClientTypes";
import { FetchTarget } from "./fetchTarget";
import { classifyArgs } from "./httpArgs";
import { HttpCall } from "./httpCall";
import type { HttpClient } from "./httpClient";
import { InflightQueries } from "./inflightQueries";
import { ModelRuntimes } from "./modelRuntimes";
import type { ErrorConstructor } from "./remoteError";
import { deepCopy, originFromEnv, sameOrigin } from "./requestScope";
import { mergeSerializedSignalInto, sharedSignalRegistry } from "./signalCatalog";
import { SignalRegistrar } from "./signalRegistrar";
import { TestClientIps } from "./testClientIps";
import { hasUploadFilesEndpoint, uploadCallOf, uploadFilesOf } from "./uploadCall";
import { ViewBridge } from "./viewBridge";
import type { WsClient } from "./wsClient";
import type { WsClientOptions } from "./wsClientOptions";

export type { FetchBridge, FetchBridgeCall, FetchClaim, FetchProxy };

const SHARED_CLIENT_KEY = Symbol.for("akanjs.fetch.sharedClient");
const globalWithSharedClient = globalThis as typeof globalThis & { [SHARED_CLIENT_KEY]?: SharedClientState };
const sharedClientState: SharedClientState = globalWithSharedClient[SHARED_CLIENT_KEY] ?? { proxy: null, origin: null };
globalWithSharedClient[SHARED_CLIENT_KEY] = sharedClientState;

export class FetchClient {
  readonly logger = new Logger("FetchClient");
  readonly #target: FetchTarget;
  readonly handler: Record<string, FetchHandler>;
  readonly slice: Record<string, SliceMeta> = {};
  readonly sortKeyMap = new Map<string, string[]>();
  readonly sortValueMap = new Map<string, { [key: string]: { [path: string]: 1 | -1 } }>();
  readonly filterQueryMap = new Map<string, { [queryKey: string]: SerializedArg[] }>();
  readonly #inflight = new InflightQueries(deepCopy);
  readonly #caller: FetchCaller;
  readonly #handlers: ClientHandlers;
  readonly #signals: SignalRegistrar;
  serializedSignal: { [key: string]: SerializedSignal } = {};
  jwt: string | null = null;

  constructor(
    origin: string,
    handler: Record<string, FetchHandler> = {},
    serializedSignal: { [key: string]: SerializedSignal } = {},
    private ErrorCls?: ErrorConstructor,
  ) {
    this.#target = new FetchTarget(origin, ErrorCls);
    this.#caller = new FetchCaller(this);
    this.#handlers = new ClientHandlers(handler, () => this.#signals.sync());
    this.handler = this.#handlers.proxy;
    const host: CallHost = { target: this.#target, caller: this.#caller, inflight: this.#inflight, ErrorCls };
    this.#signals = new SignalRegistrar(this, this.#handlers, host);
    this.applySignal(serializedSignal);
    this.#handlers.set(
      fileUploadContract.handlerKey,
      () =>
        uploadCallOf({
          serializedSignal: () => this.serializedSignal,
          bridged: () => !!this.#caller.bridgeOf(),
          refuse: (name, option) => {
            refuseInApp(name, ErrorCls);
            refuseInRender(name, option, ErrorCls);
          },
          write: (send, keepsReads) => this.#inflight.writing(send, keepsReads),
          post: ({ endpointKey, prefix }, endpoint, body, option) =>
            this.http.post(HttpCall.urlOf(endpointKey, endpoint, prefix, new Map()), body, {
              headers: this.#caller.headersOf(option),
              baseUrl: this.#target.baseUrlOf(endpoint),
              declaredTimeout: endpoint.timeout,
            }),
        }) as FetchHandler,
    );
    // An app endpoint of this name keeps it: one applied above is left alone, a later one replaces this.
    if (!hasUploadFilesEndpoint(this.serializedSignal))
      this.#handlers.set("uploadFiles", () => uploadFilesOf(this.handler[fileUploadContract.handlerKey]));
  }
  get origin(): string {
    return this.#target.origin;
  }
  get http(): HttpClient {
    return this.#target.http;
  }
  get ws(): WsClient {
    return this.#target.ws;
  }
  /** Points this client at another server; the token and every request still out stay with the last one. */
  setOrigin(origin: string) {
    if (sameOrigin(origin, this.origin)) return;
    if (sharedClientState.proxy?.instance === this) sharedClientState.origin = origin;
    this.#target.retarget(origin);
    this.setJwt(null);
    this.#inflight.forget();
  }
  /** A copy of every signal any client in this process applied, so a reader cannot change what the next applies. */
  static get sharedSerializedSignal(): { [key: string]: SerializedSignal } {
    return { ...sharedSignalRegistry.signal };
  }
  static resetSharedRegistry() {
    sharedSignalRegistry.signal = {};
    sharedSignalRegistry.version++;
  }
  /** Every client in this tab sends its queries and mutations through `bridge`, and opens no socket; `null` restores HTTP. */
  static setBridge(bridge: FetchBridge | null) {
    ViewBridge.set(bridge);
  }
  static get bridge(): FetchBridge | null {
    return ViewBridge.current;
  }
  static get bridged() {
    return !!FetchClient.bridge;
  }
  //? Called on the server by an app's generated `lib/__client/refs.ts`, with one client reference per model.
  static setModelRuntimes(references: { [refName: string]: unknown } | null) {
    ModelRuntimes.set(references);
  }
  static resetSharedClient() {
    sharedClientState.proxy = null;
    sharedClientState.origin = null;
  }
  /**
   * In a signal test every agent reaches the test server from loopback, so an IP rate limit would count them all as
   * one caller: from here on each clone names its own address (RFC 2544's benchmarking range), which loopback is
   * trusted to report.
   */
  static useTestClientIps(enabled = true) {
    TestClientIps.use(enabled);
  }
  static #resolveSharedClientProxy(origin: string) {
    if (typeof window === "undefined") return null;
    // A build asking for another origin owns its own instance; the tab-wide socket stays on the first one.
    if (sharedClientState.proxy) return sharedClientState.origin === origin ? sharedClientState.proxy : null;
    const proxy = FetchClient.#makeProxy<unknown, Record<string, SliceMeta>>(new FetchClient(origin, {}, {}));
    sharedClientState.proxy = proxy;
    sharedClientState.origin = origin;
    return proxy;
  }
  /**
   * What this client was built with and applied itself, never what it synced from another client in the process:
   * a `getSerializedSignal` macro reads this, so a lib's bundle cannot depend on which app's signals loaded first.
   */
  get ownSerializedSignal(): { [key: string]: SerializedSignal } {
    return this.#signals.own;
  }
  /** For calls neither the caller nor the endpoint budgets; `false` waits as long as the runtime will (minutes). */
  setTimeout(timeout?: number | false) {
    this.http.setTimeout(timeout);
  }
  applySignal(serializedSignal: { [key: string]: SerializedSignal }, { share = true }: { share?: boolean } = {}) {
    this.#signals.apply(serializedSignal, { share });
    return this;
  }
  //? A bridged tab has no network: the socket would fail, or under a lenient host reach whatever origin hosts the view.
  connect() {
    if (FetchClient.bridged) return;
    this.ws.connect();
  }
  connectOnUse() {
    if (FetchClient.bridged) return;
    this.ws.connectOnUse();
  }
  disconnect() {
    this.#target.disconnect();
  }
  // A server cloning toward another origin makes one-off calls; a socket it opened would reconnect forever, unclosed.
  clone({
    origin,
    connect = !((origin || this.#caller.foreign) && typeof window === "undefined"),
    jwt,
    clientIp,
    ws,
    retry,
  }: {
    origin?: string;
    connect?: boolean;
    jwt?: string;
    /** Sent as `x-real-ip`, which a server believes only from a trusted proxy — a test's loopback is one. */
    clientIp?: string | null;
    /** Over this client's own: reconnect backoff, upgrade headers and TLS, and state, revocation and error hooks. */
    ws?: WsClientOptions;
    /** This client's unless given; every call's unless it names one. A mutation retries only with a token or a session. */
    retry?: RetryPolicy | false;
  } = {}) {
    const instance = new FetchClient(origin ?? this.origin, {}, {}, this.ErrorCls);
    instance.#signals.takeOver(this.#signals);
    instance.configureWs({ ...this.#target.wsOptions, ...ws });
    instance.http.setRetry(retry ?? this.http.retry);
    instance.http.setTimeout(this.http.timeout);
    instance.#caller.foreign = this.#caller.foreign || (!!origin && !sameOrigin(origin, this.origin));
    instance.#caller.clientIp =
      clientIp !== undefined ? clientIp : TestClientIps.enabled ? TestClientIps.next() : this.#caller.clientIp;
    Object.entries(this.handler).forEach(([key, handler]) => {
      if (!(key in instance.handler)) instance.handler[key] = handler;
    });
    instance.jwt = jwt ?? (sameOrigin(instance.origin, this.origin) ? this.jwt : null);
    instance.ws.setJwt(instance.jwt);
    if (connect) instance.connect();
    return FetchClient.#makeProxy(instance);
  }
  /** Every socket this client holds or opens later: its own and one per `FetchPolicy.origin`. */
  configureWs(options: WsClientOptions) {
    this.#target.configureWs(options);
  }
  setJwt(jwt: string | null) {
    const changed = jwt !== this.jwt;
    this.jwt = jwt;
    this.ws.setJwt(jwt);
    if (changed) this.#inflight.forget();
    else this.#inflight.detach();
  }

  static makeHttpUrl(
    key: string,
    endpoint: SerializedEndpoint,
    prefix: string | undefined,
    argMap: Map<string, unknown>,
  ) {
    return HttpCall.urlOf(key, endpoint, prefix, argMap);
  }

  static claimsOf(refName: string, signal: SerializedSignal) {
    return FetchClaims.of(refName, signal);
  }
  static classifyHttpArgs(args: SerializedArg[]) {
    return classifyArgs(args);
  }
  static from<Signals extends readonly FetchSignalInput[]>(...signals: Signals): FetchClientType<Signals> {
    const serializedSignal: { [key: string]: SerializedSignal } = {};
    const handler: Record<string, FetchHandler> = {};
    signals.forEach((signal) => {
      if ("endpoint" in signal) {
        const refName = (signal as DatabaseSignal | ServiceSignal).endpoint.baseName;
        mergeSerializedSignalInto(
          serializedSignal,
          refName,
          (signal as DatabaseSignal | ServiceSignal).serializedSignal,
        );
      } else {
        Object.assign(handler, signal.handler);
        Object.entries(signal.ownSerializedSignal ?? signal.serializedSignal).forEach(([refName, signal]) => {
          mergeSerializedSignalInto(serializedSignal, refName, signal);
        });
      }
    });
    const instance = new FetchClient(originFromEnv(), handler, serializedSignal);
    return FetchClient.#makeProxy<MergeAllFetchTypes<Signals>, GetSliceMetaObjFromDatabaseSignals<Signals>>(instance);
  }
  static build<SigType extends { fetch: any }>(
    constant: object,
    serializedSignal: { [key: string]: SerializedSignal },
    {
      origin = getEnv().serverHttpUri,
      connect = false,
      base,
      timeout,
    }: {
      origin?: string;
      connect?: boolean;
      base?: FetchProxy;
      /** This app's own default request budget, for calls no endpoint and no caller gave one. */
      timeout?: number | false;
    } = {},
  ): {
    sig: ClientSignalMap<SigType>;
    fetch: SigType["fetch"];
  } {
    const shared = base ?? FetchClient.#resolveSharedClientProxy(origin);
    if (shared) shared.instance.applySignal(serializedSignal);
    const proxy =
      shared ??
      FetchClient.#makeProxy<unknown, Record<string, SliceMeta>>(new FetchClient(origin, {}, serializedSignal));
    if (timeout !== undefined) proxy.instance.setTimeout(timeout);
    if (connect) proxy.instance.connect();
    const sig = {} as any;
    Object.entries(serializedSignal).forEach(([refName, serializedSignal]) => {
      if (!serializedSignal.slice) return;
      const cnst = ConstantRegistry.getDatabase(refName, { allowEmpty: true });
      if (!cnst) return;
      const slices = Object.entries(serializedSignal.slice).map(([suffix, serializedSlice]) => {
        const { slice: sliceName } = sliceNames(refName, suffix);
        proxy.slice[sliceName] = ModelRuntimes.sliceOf(refName, sliceName, serializedSlice.args.length);
        return { refName, sliceName, serializedSlice };
      });
      sig[refName] = { refName, _slice: null, cnst, fetch: proxy, slices, serializedSignal };
    });
    return { sig, fetch: proxy as SigType["fetch"] };
  }
  static #makeProxy<FetchType, SliceMetaObj extends Record<string, SliceMeta> = Record<never, never>>(
    instance: FetchClient,
  ): FetchProxy<FetchType, SliceMetaObj> {
    return new Proxy(fetch, {
      get(target, prop) {
        if (prop in target) return (target as any)[prop];
        else if (prop === "instance") return instance;
        //? Before the handler lookup, whose miss syncs every signal of the process into this client.
        else if (prop === "ownSerializedSignal") return instance.ownSerializedSignal;
        else if (typeof prop === "string") {
          const handler = instance.#handlers.get(prop);
          if (handler) return handler;
        }
        const value = (instance as unknown as Record<PropertyKey, unknown>)[prop];
        // Bound to the instance: with `this` as the proxy, `#private` fields throw (`fetch.setJwt()` on `#originWs`).
        return typeof value === "function" ? value.bind(instance) : value;
      },
    }) as FetchProxy<FetchType, SliceMetaObj>;
  }
}
