import type { BackoffPolicy } from "./backoff";
import type { ChangedFields } from "./changedFields";

/** Its first wait is 500 ms unless `min` names one. */
export interface RetryPolicy extends BackoffPolicy {
  /** Tries in all, the first one included; 4 unless named. */
  attempts?: number;
  /**
   * Milliseconds a try may go without an answer before the next one is sent, counted to the answer's head. A query's is
   * 15 seconds unless named; a mutation has none unless named, and an upload never has one. An endpoint that declares a
   * longer `timeout` gets that long. A query's body then counts as lost once nothing more of it comes for this long, or
   * for 15 seconds if that is shorter: one still arriving is never cut, nor is a stream or a mutation's answer. The last
   * try gets all that is left of the call's own `timeout`, and `false` gives every try that.
   */
  tryTimeout?: number | false;
}

export interface FetchPolicy<_Returns = unknown> {
  crystalize?: boolean;
  origin?: string;
  token?: string;
  /** Milliseconds, or `false` to wait as long as the runtime will; overrides the endpoint's declared `timeout`. */
  timeout?: number | false;
  /**
   * Cancels a query, which then rejects with the signal's reason; its request stops once no other caller waits on it.
   * A mutation ignores it, since one already sent may have run.
   */
  signal?: AbortSignal;
  /**
   * `pubsub` only: called when the room may have missed events — after a resubscribe, at a frame the server dropped
   * for this socket, or once the server's link to the app's other servers returns — so refetch what the room shows.
   */
  onResync?: () => void;
  /**
   * `pubsub` only: called once, when the server first accepts the subscription. What was published between a page's
   * first read and then never reached it, so refetch what the room shows; a query still running is not joined.
   */
  onJoined?: () => void;
  /**
   * `pubsub` only: called once when the server refused the room for a limit (429), with the error it sent; the room is
   * dropped, so a reconnect does not send it again, and subscribing anew tries again.
   */
  onRefused?: (error: unknown) => void;
  /**
   * Tries again when the server is unreachable, restarting (502/503), too slow (504) or limiting (429, after its
   * Retry-After). A mutation retries under one `Idempotency-Key`, which the server runs once; one of a caller with no
   * session is sent once. `false` turns a client's default off.
   */
  retry?: RetryPolicy | false;
  /**
   * For what a page reads by itself, with nobody waiting (a badge, a poll, a list as the tab returns). A server out of
   * reach is asked until it answers, a minute apart at the most and sooner when the line is back or the tab is shown; so
   * is one behind a line that only loses its packets. One that is too slow gets 15, 30, then 60 seconds, or the declared
   * `timeout` if that is longer, and the third late answer rejects with `base.error.gatewayTimeout`; a refusal rejects
   * at once. `signal` ends it. `retry` changes the first limit and the waits for a server out of reach, and its
   * `attempts` count every try. Outside a page it is six tries within the call's own `timeout` unless `retry` says
   * otherwise, and one while a page renders, whose visitor waits. A mutation and a stream ignore it. A store action given
   * it fails with a line in the log and no message on screen.
   */
  untilAnswered?: boolean;
  /**
   * `update<Model>` only: the fields of `data` the caller changed. The server sets these and leaves every other as it is
   * stored by then. Given with the value each was read with, it answers 409 `base.error.changedMeanwhile` when someone
   * else has changed one of them since.
   */
  changed?: ChangedFields;
  /**
   * Sent as `Idempotency-Key` on a mutation, in 256 characters at most: a server that already ran it with this key for
   * this caller answers that run's result. A signed-out call runs once under a random UUID alone, and a repeat of it is
   * refused with 409 `base.error.alreadyDone`, since that run's answer is not kept.
   */
  idempotencyKey?: string;
  /**
   * Lets this mutation run while a page renders, where it is otherwise refused: opening a link to the page performs
   * it, so only a write that is harmless to repeat and safe for anyone to trigger may pass it.
   */
  duringRender?: boolean;
  /**
   * Marks a write that changes nothing a query reads back, such as a typing notice: queries already in flight and the
   * pages a link prefetched survive it, where any other write sends them again.
   */
  keepsReads?: boolean;
  /**
   * For a mutation sent as its page is left, a draft or a read mark: the browser goes on sending it once the tab or the
   * page is gone, where it would drop any other. Nobody hears the answer by then, so nothing tries it again. A browser
   * carries 64 KB of these at once; one past that, or one with a file, goes as any other does.
   */
  keepalive?: boolean;
  /**
   * `false` sends a call made while the server renders a page without the visitor's session or address, so it answers
   * as to a stranger and the render can stay in the route result cache. An explicit `token` and the client's own `jwt`
   * and `clientIp` still go, and a browser's call is unchanged. Only for an endpoint that answers every caller alike:
   * every visitor's render then shares one budget under the server's own address, so give that endpoint
   * `rateLimit: false` (or exempt it) rather than an address budget, or one client forcing renders spends it for
   * everyone.
   */
  forwardVisitor?: boolean;
}

/** @internal */
export type SnakeCase<S extends string> = S extends `${infer T}_${infer U}` ? `${Lowercase<T>}_${SnakeCase<U>}` : S;
/** @internal */
export type SnakeCaseObj<T> = {
  [K in keyof T as SnakeCase<K & string>]: T[K] extends object ? SnakeCaseObj<T[K]> : T[K];
};
/** @internal */
export type SnakeMsg<Msg> = SnakeCaseObj<Msg>;

/** @internal Name-based dispatch over a generated surface: `as DynamicRecord` to index, then cast the read, never `as any`. */
export type DynamicRecord<Value = unknown> = { [key: string]: Value };
