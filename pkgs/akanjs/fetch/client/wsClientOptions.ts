import type { BackoffPolicy } from "akanjs/common";

export interface WsClientReconnectOptions extends BackoffPolicy {
  /** Attempts in a row before the client gives up; unset, it never does. */
  maxAttempts?: number;
}

export type WsClientState = "connecting" | "open" | "closed" | "gaveUp";

export interface WsClientOptions {
  /** `false` stays closed after a drop. */
  reconnect?: WsClientReconnectOptions | false;
  /** Sent with the upgrade by a server-side client, the token among them as `authorization`; a browser sends none. */
  headers?: Record<string, string>;
  tls?: { rejectUnauthorized?: boolean; ca?: string | string[] };
  onStateChange?: (state: WsClientState) => void;
  /** A room the server took back when the credential changed. */
  onRevoked?: (roomId: string) => void;
  /**
   * A frame the server answered with an error, and the subscribe or message key it answered. A room that fails with a
   * 5xx is asked for again until it is accepted, and only its first failure is told.
   */
  onError?: (error: unknown, key?: string) => void;
  /**
   * Awaited, up to `WsClient.renewTimeoutMs`, before the reconnect that follows the server closing the socket at its
   * credential's expiry: renew the session cookie, or call `setJwt`, so the new handshake carries a live credential.
   */
  onCredentialExpired?: () => unknown;
  /** @internal Called right before a handshake, which carries the cookies of that moment. */
  onHandshake?: () => void;
  /**
   * Messages kept while the socket is down, the oldest dropped past it; 100 unless named, `0` keeps none and says so
   * once, and a negative limit or `Infinity` keeps every one. Subscribes never queue here: every room is sent again
   * on open.
   */
  outboxLimit?: number;
  /**
   * For a page in view that wants a silent socket noticed sooner than after 70 seconds, such as a chat; a hidden page and
   * a client without a page keep to that. It may be set while the socket is open, and `undefined` takes it back.
   */
  heartbeat?: WsHeartbeatOptions;
}

export interface WsHeartbeatOptions {
  /** How often the server is asked whether the socket is there: 5 seconds at least, 22.5 at most. */
  everyMs: number;
  /**
   * How long a question waits before another socket is tried, and takes the place of this one if the app answers there:
   * `everyMs` at least, 45 seconds at most. It doubles with each that did not help, up to those 45 seconds.
   */
  silenceMs: number;
}
