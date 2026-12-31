import type { TextData } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import type { SerializedArg } from "akanjs/signal";
import type { ReactNode } from "react";
import { ClientRuntimeError } from "./clientRuntimeError";
import type { TransMessageOption } from "./makePageProto";

type RuntimeTranslate = ((key: string, param?: TextData) => string) & {
  _: (key: string, param?: TextData) => string;
  rich: (key: string, param?: TextData) => ReactNode;
  trans: <Returns extends ReactNode>(
    translation: Record<"en" | "ko" | (string & {}), Returns>,
  ) => Returns extends string ? string : Returns;
};

type RuntimePage = {
  path: string;
  l: RuntimeTranslate;
  lang: string;
};

type RuntimeMsg = {
  info: (key: string, option?: TransMessageOption) => void;
  success: (key: string, option?: TransMessageOption) => void;
  error: (key: string, option?: TransMessageOption) => void;
  warning: (key: string, option?: TransMessageOption) => void;
  loading: (key: string, option?: TransMessageOption) => void;
};

type RuntimeErr = {
  new (key: string, data?: Record<string, unknown>, option?: Record<string, unknown>): Error;
  BadRequest?: RuntimeErr;
  Conflict?: RuntimeErr;
  Forbidden?: RuntimeErr;
  NotFound?: RuntimeErr;
  Unauthorized?: RuntimeErr;
  fromJSON?: (payload: Record<string, unknown>) => Error;
  [key: string]: unknown;
};

type RuntimeWs = {
  connected: boolean;
  state?: "connecting" | "open" | "closed" | "gaveUp";
  connect?: (option?: { fresh?: boolean }) => void;
  awaitsRooms?: boolean;
  configure?: (options: { onHandshake: () => void }) => unknown;
  on: (event: string, handler: (...args: unknown[]) => void) => void;
  off: (event: string, handler: (...args: unknown[]) => void) => void;
};

type RuntimeFetch = typeof globalThis.fetch & {
  instance: unknown;
  origin: string;
  serializedSignal: Record<string, unknown>;
  setJwt: (jwt: string | null) => void;
  setOrigin: (origin: string) => void;
  slice: Record<string, SliceMeta>;
  /** Sort keys per model refName, registered from each serialized signal's filter. */
  sortKeyMap?: Map<string, string[]>;
  /** Filter queries per model refName, with the args each one takes — what the root slice picks from. */
  filterQueryMap?: Map<string, { [queryKey: string]: SerializedArg[] }>;
  ws: RuntimeWs;
  [key: string]: unknown;
};

export interface ClientRuntime {
  msg: RuntimeMsg;
  Err: RuntimeErr;
  usePage: () => RuntimePage;
  fetch: RuntimeFetch;
  sig: Record<PropertyKey, unknown>;
}

const CLIENT_RUNTIME_KEY = Symbol.for("akanjs.client.runtime");

type RuntimeScope = "app" | "lib";

type RuntimeState = {
  runtime: ClientRuntime | null;
  scope: RuntimeScope | null;
  waitingJwt?: string;
  lastSignedIn?: string | null;
};

const globalWithRuntime = globalThis as typeof globalThis & { [CLIENT_RUNTIME_KEY]?: RuntimeState };
const state = globalWithRuntime[CLIENT_RUNTIME_KEY] ?? { runtime: null, scope: null };
globalWithRuntime[CLIENT_RUNTIME_KEY] = state;

const missingRuntimeError = () =>
  new ClientRuntimeError(
    "runtimeNotRegistered",
    "Akan client runtime is not registered. Import the generated app client first.",
  );

export const registerClientRuntime = <Runtime>(
  runtime: Runtime,
  { scope = "app" }: { scope?: RuntimeScope } = {},
): Runtime => {
  if (state.scope === "app" && scope === "lib") return runtime;
  state.runtime = runtime as ClientRuntime;
  state.scope = scope;
  const { waitingJwt } = state;
  state.waitingJwt = undefined;
  if (waitingJwt) state.runtime.fetch.setJwt(waitingJwt);
  return runtime;
};

const getClientRuntime = () => {
  if (!state.runtime) throw missingRuntimeError();
  return state.runtime;
};

/** @internal */
export const isClientRuntimeRegistered = () => state.runtime !== null;

/**
 * Signs the app client in: now, or once the one a handler of `background.ts` imports by itself registers.
 * @internal
 */
export const signInClientRuntime = (jwt: string) => {
  if (state.runtime) state.runtime.fetch.setJwt(jwt);
  else state.waitingJwt = jwt;
};

/** @internal */
export const waitingJwt = () => state.waitingJwt;

/**
 * `signedInPeople` of the token the page last acted with: empty once somebody signed out, left as it is by a session that
 * ends by itself. Kept here, as the store's bundle holds a copy of `cookie.ts` that announces nobody.
 * @internal
 */
export const lastSignedIn = () => state.lastSignedIn ?? null;

/** @internal */
export const noteSignedIn = (people: string | null) => {
  state.lastSignedIn = people;
};

export const msg = /* @__PURE__ */ new Proxy({} as ClientRuntime["msg"], {
  get(_target, prop, receiver) {
    return Reflect.get(getClientRuntime().msg, prop, receiver);
  },
  set(_target, prop, value) {
    return Reflect.set(getClientRuntime().msg, prop, value);
  },
});

const ErrTarget = function AkanClientRuntimeErr(...args: ConstructorParameters<RuntimeErr>) {
  return Reflect.construct(getClientRuntime().Err, args);
} as unknown as RuntimeErr;

Object.defineProperty(ErrTarget, Symbol.hasInstance, {
  value(instance: unknown) {
    return instance instanceof getClientRuntime().Err;
  },
});

export const Err = /* @__PURE__ */ new Proxy(ErrTarget, {
  get(_target, prop, receiver) {
    return Reflect.get(getClientRuntime().Err, prop, receiver);
  },
  construct(_target, args) {
    return Reflect.construct(getClientRuntime().Err, args);
  },
  apply(_target, _thisArg, args) {
    return Reflect.construct(getClientRuntime().Err, args);
  },
});

export const usePage: ClientRuntime["usePage"] = (...args) => getClientRuntime().usePage(...args);

export const fetch = /* @__PURE__ */ new Proxy(
  (...args: Parameters<typeof globalThis.fetch>) => getClientRuntime().fetch(...args),
  {
    get(_target, prop, receiver) {
      return Reflect.get(getClientRuntime().fetch, prop, receiver);
    },
    set(_target, prop, value, receiver) {
      return Reflect.set(getClientRuntime().fetch, prop, value, receiver);
    },
    apply(_target, thisArg, args) {
      return Reflect.apply(getClientRuntime().fetch, thisArg, args);
    },
  },
) as RuntimeFetch;

export const sig = /* @__PURE__ */ new Proxy({} as ClientRuntime["sig"], {
  get(_target, prop, receiver) {
    return Reflect.get(getClientRuntime().sig, prop, receiver);
  },
});
