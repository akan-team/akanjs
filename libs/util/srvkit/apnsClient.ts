import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { type ClientHttp2Session, connect, constants } from "node:http2";

import type { PushNotificationMessage } from "./pushNotificationServer.type";

export interface ApnsCredentials {
  teamId: string;
  keyId: string;
  // The .p8 signing key's PEM text.
  privateKey: string;
  // The app's bundle id, sent as `apns-topic`.
  bundleId: string;
  // Unset: production first, and the sandbox for a token production calls bad (a development build's token).
  environment?: "production" | "sandbox";
}

export type ApnsEnvironment = "production" | "sandbox";

export type ApnsResult = { ok: true } | { ok: false; status: number; reason: string };

//? `start` goes to the app's push-to-start token and APNs requires its alert; update and end to an activity's token.
export type LiveActivityPush = {
  data: Record<string, unknown>;
  alert?: { title: string; body: string };
  staleDate?: number;
  relevanceScore?: number;
  // Below 10 lets APNs hold the update to save the phone's power; iOS budgets the 10s an app sends.
  priority?: 5 | 10;
} & (
  | { event: "start"; kind: string; alert: { title: string; body: string } }
  | { event: "update" }
  | { event: "end"; dismissAt?: number }
);

interface ApnsResponse {
  status: number;
  reason: string;
  isRefused?: boolean;
}

interface ApnsLink {
  session: ClientHttp2Session;
  answeredAt: number;
  probe: Promise<boolean> | null;
}

export class ApnsClient {
  static readonly hosts: { [env in ApnsEnvironment]: string } = {
    production: "https://api.push.apple.com",
    sandbox: "https://api.sandbox.push.apple.com",
  };
  //? Apple refuses a provider token older than an hour and answers TooManyProviderTokenUpdates to one renewed
  //? more often than every 20 minutes, so one token serves 50 minutes.
  static readonly tokenLifetimeMs = 50 * 60 * 1000;
  static readonly requestTimeoutMs = 20_000;
  static readonly idleMs = 30_000;
  static readonly pingTimeoutMs = 3_000;
  static readonly liveActivityPayloadBytes = 4096;

  readonly #credentials: ApnsCredentials;
  readonly #hosts: { [env in ApnsEnvironment]: string };
  readonly #requestTimeoutMs: number;
  readonly #idleMs: number;
  readonly #pingTimeoutMs: number;
  readonly #links = new Map<ApnsEnvironment, ApnsLink>();
  #key: KeyObject | null = null;
  #providerToken: { value: string; issuedAt: number } | null = null;

  constructor(
    credentials: ApnsCredentials,
    {
      hosts = ApnsClient.hosts,
      requestTimeoutMs = ApnsClient.requestTimeoutMs,
      idleMs = ApnsClient.idleMs,
      pingTimeoutMs = ApnsClient.pingTimeoutMs,
    } = {},
  ) {
    this.#credentials = credentials;
    this.#hosts = hosts;
    this.#requestTimeoutMs = requestTimeoutMs;
    this.#idleMs = idleMs;
    this.#pingTimeoutMs = pingTimeoutMs;
  }

  static #base64url(value: string | Buffer) {
    return Buffer.from(value).toString("base64url");
  }

  providerToken(now = Date.now()) {
    if (this.#providerToken && now - this.#providerToken.issuedAt < ApnsClient.tokenLifetimeMs)
      return this.#providerToken.value;
    this.#key ??= createPrivateKey(this.#credentials.privateKey.replace(/\\n/g, "\n"));
    const header = ApnsClient.#base64url(JSON.stringify({ alg: "ES256", kid: this.#credentials.keyId }));
    const claims = ApnsClient.#base64url(
      JSON.stringify({ iss: this.#credentials.teamId, iat: Math.floor(now / 1000) }),
    );
    //? JWS ES256 is the raw r||s pair, not the DER sequence node signs by default.
    const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key: this.#key, dsaEncoding: "ieee-p1363" });
    const value = `${header}.${claims}.${ApnsClient.#base64url(signature)}`;
    this.#providerToken = { value, issuedAt: now };
    return value;
  }

  //? The deep link sits at the top level beside `aps`: the native push plugin hands the app every key but `aps`.
  static payloadOf({ title, body, url, tag, badge, data }: PushNotificationMessage) {
    return {
      aps: {
        alert: { title, body },
        sound: "default",
        "mutable-content": 1,
        ...(badge !== undefined ? { badge } : {}),
        ...(tag ? { "thread-id": tag } : {}),
      },
      ...(data ?? {}),
      ...(url ? { url } : {}),
    };
  }

  //? The extension decodes `content-state` as its ContentState, whose `data` is the object as JSON text.
  static liveActivityPayloadOf(push: LiveActivityPush, now = Date.now()) {
    const seconds = (ms: number) => Math.floor(ms / 1000);
    return {
      aps: {
        timestamp: seconds(now),
        event: push.event,
        "content-state": { data: JSON.stringify(push.data) },
        ...(push.staleDate !== undefined ? { "stale-date": seconds(push.staleDate) } : {}),
        ...(push.relevanceScore !== undefined ? { "relevance-score": push.relevanceScore } : {}),
        ...(push.event === "end" && push.dismissAt !== undefined ? { "dismissal-date": seconds(push.dismissAt) } : {}),
        ...(push.alert ? { alert: { ...push.alert, sound: "default" } } : {}),
        ...(push.event === "start"
          ? { "attributes-type": "AkanActivityAttributes", attributes: { kind: push.kind }, "input-push-token": 1 }
          : {}),
      },
    };
  }

  async send(deviceToken: string, message: PushNotificationMessage): Promise<ApnsResult> {
    return await this.#deliver(deviceToken, JSON.stringify(ApnsClient.payloadOf(message)), {
      "apns-topic": this.#credentials.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      ...(message.tag ? { "apns-collapse-id": message.tag.slice(0, 64) } : {}),
    });
  }

  async sendLiveActivity(token: string, push: LiveActivityPush): Promise<ApnsResult> {
    const payload = JSON.stringify(ApnsClient.liveActivityPayloadOf(push));
    if (Buffer.byteLength(payload) > ApnsClient.liveActivityPayloadBytes)
      return { ok: false, status: 413, reason: "PayloadTooLarge" };
    return await this.#deliver(token, payload, {
      "apns-topic": `${this.#credentials.bundleId}.push-type.liveactivity`,
      "apns-push-type": "liveactivity",
      "apns-priority": String(push.priority ?? 10),
    });
  }

  async #deliver(deviceToken: string, payload: string, headers: Record<string, string>): Promise<ApnsResult> {
    const environments: ApnsEnvironment[] = this.#credentials.environment
      ? [this.#credentials.environment]
      : ["production", "sandbox"];
    let response: ApnsResponse = { status: 0, reason: "NotSent" };
    for (const environment of environments) {
      response = await this.#request(environment, deviceToken, payload, headers);
      if (response.isRefused) response = await this.#request(environment, deviceToken, payload, headers);
      if (response.status === 200) return { ok: true };
      if (response.reason !== "BadDeviceToken") break;
    }
    return { ok: false, status: response.status, reason: response.reason };
  }

  // The token will never be delivered to again, so its owner should stop storing it.
  static isGone({ status, reason }: { status: number; reason: string }) {
    return status === 410 || reason === "BadDeviceToken";
  }

  close() {
    for (const { session } of this.#links.values()) session.close();
    this.#links.clear();
  }

  //? A NAT or load balancer drops an idle connection without closing it, and every request on it only times out.
  async #liveLink(environment: ApnsEnvironment): Promise<ApnsLink> {
    const link = this.#links.get(environment);
    if (!link || link.session.closed || link.session.destroyed) return this.#connect(environment);
    if (Date.now() - link.answeredAt < this.#idleMs) return link;
    link.probe ??= this.#ping(link.session);
    const isAlive = await link.probe;
    link.probe = null;
    if (isAlive) {
      link.answeredAt = Date.now();
      return link;
    }
    this.#drop(environment, link);
    return this.#links.get(environment) ?? this.#connect(environment);
  }

  #connect(environment: ApnsEnvironment) {
    const link: ApnsLink = { session: connect(this.#hosts[environment]), answeredAt: Date.now(), probe: null };
    const forget = () => this.#forget(environment, link);
    link.session.on("error", forget);
    link.session.on("goaway", forget);
    link.session.on("close", forget);
    link.session.unref();
    this.#links.set(environment, link);
    return link;
  }

  #forget(environment: ApnsEnvironment, link: ApnsLink) {
    if (this.#links.get(environment) === link) this.#links.delete(environment);
  }

  #drop(environment: ApnsEnvironment, link: ApnsLink) {
    this.#forget(environment, link);
    link.session.close();
  }

  #ping(session: ClientHttp2Session) {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), this.#pingTimeoutMs);
      const settle = (isAlive: boolean) => {
        clearTimeout(timer);
        resolve(isAlive);
      };
      try {
        if (!session.ping((error) => settle(!error))) settle(false);
      } catch {
        settle(false);
      }
    });
  }

  //? Both mean the stream was never processed (RFC 9113 8.7), so sending it again cannot notify a phone twice.
  static #isRefused(rstCode: number | undefined, error: NodeJS.ErrnoException) {
    return rstCode === constants.NGHTTP2_REFUSED_STREAM || error.code === "ERR_HTTP2_GOAWAY_SESSION";
  }

  async #request(
    environment: ApnsEnvironment,
    deviceToken: string,
    payload: string,
    headers: Record<string, string>,
  ): Promise<ApnsResponse> {
    const link = await this.#liveLink(environment);
    return await new Promise((resolve) => {
      let status = 0;
      let text = "";
      const settle = (response: ApnsResponse) => {
        clearTimeout(timer);
        resolve(response);
      };
      const open = () =>
        link.session.request({
          ":method": "POST",
          ":path": `/3/device/${deviceToken}`,
          authorization: `bearer ${this.providerToken()}`,
          "content-type": "application/json",
          ...headers,
        });
      let request: ReturnType<typeof open>;
      try {
        request = open();
      } catch (error) {
        resolve({ status: 0, reason: error instanceof Error ? error.message : String(error) });
        return;
      }
      const timer = setTimeout(() => {
        request.close();
        this.#drop(environment, link);
        settle({ status: 0, reason: "Timeout" });
      }, this.#requestTimeoutMs);
      request.setEncoding("utf8");
      request.on("response", (responseHeaders) => {
        link.answeredAt = Date.now();
        status = Number(responseHeaders[":status"] ?? 0);
      });
      request.on("data", (chunk: string) => {
        text += chunk;
      });
      request.on("end", () => {
        if (status === 200) return settle({ status, reason: "" });
        try {
          settle({ status, reason: (JSON.parse(text) as { reason?: string }).reason ?? "Unknown" });
        } catch {
          settle({ status, reason: text || "Unknown" });
        }
      });
      request.on("error", (error) =>
        settle({ status: 0, reason: error.message, isRefused: ApnsClient.#isRefused(request.rstCode, error) }),
      );
      request.end(payload);
    });
  }
}
