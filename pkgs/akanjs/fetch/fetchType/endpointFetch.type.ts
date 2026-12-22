import type { ByteStream, ENDPOINT_META, PromiseOrObject } from "akanjs/base";
import type { FetchPolicy } from "akanjs/common";
import type {
  EndpInfoArgs,
  EndpInfoClientReturns,
  EndpInfoNullable,
  EndpInfoReqType,
  EndpInfoReturnRef,
  EndpointCls,
  EndpointInfo,
  PromptMessage,
  SlceCnstFull,
  SlceCnstInsight,
  SlceCnstLight,
  SliceCls,
} from "akanjs/signal";

// `Any` returns `unknown`, which every model extends, so it is let through before the model mapping below.
type ExtendedEndpointReturn<ClientReturns, Full, Light, Insight> = unknown extends ClientReturns
  ? ClientReturns
  : ClientReturns extends (infer R)[]
    ? ExtendedEndpointReturn<R, Full, Light, Insight>[]
    : Full extends ClientReturns
      ? Full
      : Light extends ClientReturns
        ? Light
        : Insight extends ClientReturns
          ? Insight
          : ClientReturns;

type EndpointClientReturns<E, SlceCls extends SliceCls | never> = [SlceCls] extends [never]
  ? EndpInfoClientReturns<E>
  : ExtendedEndpointReturn<
      EndpInfoClientReturns<E>,
      SlceCnstFull<SlceCls>,
      SlceCnstLight<SlceCls>,
      SlceCnstInsight<SlceCls>
    >;

type OrNull<T, Nullable> = Nullable extends true ? T | null : T;

type EndpInfoReturns<E, SlceCls extends SliceCls | never> = OrNull<
  EndpointClientReturns<E, SlceCls>,
  EndpInfoNullable<E>
>;

/** A `ByteStream` call's: the answer is no model to crystalize, and no key replays it. */
export type StreamFetchPolicy = Omit<FetchPolicy, "crystalize" | "idempotencyKey"> & { idempotencyKey?: never };

//? Identity, not assignability: an `any` or `never` return would otherwise match.
type FetchPolicyOf<E> =
  (<T>() => T extends EndpInfoReturnRef<E> ? 1 : 2) extends <T>() => T extends typeof ByteStream ? 1 : 2
    ? StreamFetchPolicy
    : FetchPolicy;

type QueryOrMutationFetchFn<E, SlceCls extends SliceCls | never> = (
  ...args: [...EndpInfoArgs<E>, fetchPolicy?: FetchPolicyOf<E>]
) => Promise<EndpInfoReturns<E, SlceCls>>;

/** Typed off `PromptResult` rather than the endpoint's return ref, which is the `Any` carrier a prompt rides on. */
type PromptFetchFn<E> = (...args: [...EndpInfoArgs<E>, fetchPolicy?: FetchPolicy]) => Promise<PromptMessage[]>;

type MessageEmitFn<E> = (...args: [...EndpInfoArgs<E>, fetchPolicy?: FetchPolicy]) => void;

type MessageListenFn<E, SlceCls extends SliceCls | never> = (
  handleEvent: (data: EndpInfoReturns<E, SlceCls>) => PromiseOrObject<void>,
  options?: FetchPolicy,
) => () => void;

type PubsubSubscribeFn<E, SlceCls extends SliceCls | never> = (
  ...args: [
    ...EndpInfoArgs<E>,
    handleEvent: (data: EndpInfoReturns<E, SlceCls>) => PromiseOrObject<void>,
    options?: FetchPolicy,
  ]
) => () => void;

type PrimaryFetchFn<E, SlceCls extends SliceCls | never> =
  EndpInfoReqType<E> extends "query" | "mutation"
    ? QueryOrMutationFetchFn<E, SlceCls>
    : EndpInfoReqType<E> extends "prompt"
      ? PromptFetchFn<E>
      : EndpInfoReqType<E> extends "message"
        ? MessageEmitFn<E>
        : never;

type PrimaryFetchType<EInfoObj extends { [key: string]: EndpointInfo }, SlceCls extends SliceCls | never> = {
  [
    K in keyof EInfoObj as EndpInfoReqType<EInfoObj[K]> extends "query" | "mutation" | "prompt" | "message" ? K : never
  ]: PrimaryFetchFn<EInfoObj[K], SlceCls>;
};

type PubsubFetchType<EInfoObj extends { [key: string]: EndpointInfo }, SlceCls extends SliceCls | never> = {
  [
    K in keyof EInfoObj as EndpInfoReqType<EInfoObj[K]> extends "pubsub"
      ? K extends string
        ? `subscribe${Capitalize<K>}`
        : never
      : never
  ]: PubsubSubscribeFn<EInfoObj[K], SlceCls>;
};

type MessageListenFetchType<EInfoObj extends { [key: string]: EndpointInfo }, SlceCls extends SliceCls | never> = {
  [
    K in keyof EInfoObj as EndpInfoReqType<EInfoObj[K]> extends "message"
      ? K extends string
        ? `listen${Capitalize<K>}`
        : never
      : never
  ]: MessageListenFn<EInfoObj[K], SlceCls>;
};

export type GetFetchTypeFromEndpoint<
  EndpCls extends EndpointCls,
  SlceCls extends SliceCls | never = never,
  _EndpointInfoObj extends { [key: string]: EndpointInfo } = EndpCls[typeof ENDPOINT_META],
> = PrimaryFetchType<_EndpointInfoObj, SlceCls> &
  PubsubFetchType<_EndpointInfoObj, SlceCls> &
  MessageListenFetchType<_EndpointInfoObj, SlceCls>;
