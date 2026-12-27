import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { type ClientHttp2Session, connect, constants } from "node:http2";

import { outsideCall } from "akanjs/server";

import { pushButtonsPlace } from "../common/pushButtonsPlace";
import { hashToken } from "./authToken";
import type { PushNotificationMessage, SilentPush } from "./pushNotificationServer.type";

export interface ApnsCredentials {
  teamId: string;
  keyId: string;
  // The .p8 signing key's PEM text.
  privateKey: string;
  // The app's bundle id, sent as `apns-topic`.
  bundleId: string;
  // Unset: production first, and the sandbox for a token production calls bad (a development build's token).
  // On a server that holds a copy of production's data, name "sandbox", or its pushes reach real phones.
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
  isUnsent?: boolean;
  providerToken?: string;
}

interface ApnsLink {
  session: ClientHttp2Session;
  isOpened: boolean;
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
  static readonly tokenRenewalMs = 20 * 60 * 1000;
  static readonly tokenRefusals = ["ExpiredProviderToken", "InvalidProviderToken"];
  static readonly requestTimeoutMs = 20_000;
  static readonly idleMs = 30_000;
  static readonly pingTimeoutMs = 3_000;
  static readonly liveActivityPayloadBytes = 4096;
  static readonly retryDelaysMs = [250, 1_500, 5_000];
  // Apple caps the streams of one connection well above this; the bound only keeps memory flat.
  static readonly streamMaxNum = 100;
  // Apple answers with these when it took nothing: too many at once for the device, or its own trouble.
  static readonly busyStatuses = [429, 500, 503];

  readonly #credentials: ApnsCredentials;
  readonly #hosts: { [env in ApnsEnvironment]: string };
  readonly #requestTimeoutMs: number;
  readonly #idleMs: number;
  readonly #pingTimeoutMs: number;
  readonly #retryDelaysMs: readonly number[];
  readonly #newestOf = new Map<string, symbol>();
  readonly #waiters: (() => void)[] = [];
  #streamNum = 0;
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
      retryDelaysMs = ApnsClient.retryDelaysMs as readonly number[],
    } = {},
  ) {
    this.#credentials = credentials;
    this.#hosts = hosts;
    this.#requestTimeoutMs = requestTimeoutMs;
    this.#idleMs = idleMs;
    this.#pingTimeoutMs = pingTimeoutMs;
    this.#retryDelaysMs = retryDelaysMs;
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

  //? A token made while this clock was wrong stays refused after it was put right. One that is young by this clock is
  //? kept: made anew it would be refused again, and Apple counts the renewals.
  #renewRefusedToken({ reason, providerToken }: ApnsResponse, now = Date.now()) {
    if (!ApnsClient.tokenRefusals.includes(reason)) return false;
    const held = this.#providerToken;
    if (held?.value !== providerToken) return true;
    const ageMs = now - (held?.issuedAt ?? 0);
    if (ageMs >= 0 && ageMs < ApnsClient.tokenRenewalMs) return false;
    this.#providerToken = null;
    return true;
  }

  //? The header takes 64 bytes of plain ASCII, and a tag may be any text.
  static #collapseIdOf(tag: string) {
    return /^[\x20-\x7e]{1,64}$/.test(tag) ? tag : hashToken(tag);
  }

  /** The sender's name stands in for a missing `subtitle`, unless the title already says it. */
  static secondLineOf({ title, subtitle, sender }: Pick<PushNotificationMessage, "title" | "subtitle" | "sender">) {
    return subtitle ?? (sender?.name === title ? undefined : sender?.name);
  }

  //? The deep link and sender metadata sit beside `aps`: the native push plugin and iOS NSE read every key outside `aps`.
  static payloadOf({
    title,
    subtitle,
    body,
    imageUrl,
    url,
    tag,
    group = tag,
    sound,
    badge,
    conversationTitle,
    sender,
    buttons,
    ticket,
    data,
  }: PushNotificationMessage & { ticket?: string }) {
    const secondLine = ApnsClient.secondLineOf({ title, subtitle, sender });
    return {
      aps: {
        alert: { title, ...(secondLine ? { subtitle: secondLine } : {}), body },
        sound: sound ? `${sound}.wav` : "default",
        "mutable-content": 1,
        ...(badge !== undefined ? { badge } : {}),
        ...(group ? { "thread-id": group } : {}),
        ...(buttons ? { category: `${ticket ? "akan.answer" : "akan.push"}.${buttons}` } : {}),
      },
      ...(data ?? {}),
      ...(ticket ? { [pushButtonsPlace.ticket]: ticket } : {}),
      ...(url ? { url } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(conversationTitle ? { conversationTitle } : {}),
      ...(sender ? { sender } : {}),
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

  async send(deviceToken: string, message: PushNotificationMessage & { ticket?: string }): Promise<ApnsResult> {
    const collapseId = message.tag && ApnsClient.#collapseIdOf(message.tag);
    const expireAt = message.expireAt && Math.floor(message.expireAt.getTime() / 1000);
    const headers = {
      "apns-priority": "10",
      ...(collapseId ? { "apns-collapse-id": collapseId } : {}),
      ...(expireAt ? { "apns-expiration": String(expireAt) } : {}),
    };
    return await this.#deliver(deviceToken, ApnsClient.payloadOf(message), headers, collapseId || null);
  }

  //? Badge-only still goes as an alert push; priority 5 lets the device take it at its next wake-up.
  async sendBadge(deviceToken: string, badge: number): Promise<ApnsResult> {
    return await this.#deliver(deviceToken, { aps: { badge } }, { "apns-priority": "5" }, "badge");
  }

  //? Apple refuses a background push of any other priority. The data sits beside `aps`, as in `payloadOf`.
  async sendSilent(deviceToken: string, { data, tag, expireAt }: SilentPush): Promise<ApnsResult> {
    const headers = {
      "apns-push-type": "background",
      "apns-priority": "5",
      ...(tag ? { "apns-collapse-id": ApnsClient.#collapseIdOf(tag) } : {}),
      ...(expireAt ? { "apns-expiration": String(Math.floor(expireAt.getTime() / 1000)) } : {}),
    };
    return await this.#deliver(deviceToken, { aps: { "content-available": 1 }, ...data }, headers, tag ?? null);
  }

  async sendLiveActivity(token: string, push: LiveActivityPush): Promise<ApnsResult> {
    const body = ApnsClient.liveActivityPayloadOf(push);
    if (Buffer.byteLength(JSON.stringify(body)) > ApnsClient.liveActivityPayloadBytes)
      return { ok: false, status: 413, reason: "PayloadTooLarge" };
    const headers = {
      "apns-topic": `${this.#credentials.bundleId}.push-type.liveactivity`,
      "apns-push-type": "liveactivity",
      "apns-priority": String(push.priority ?? 10),
    };
    return await this.#deliver(token, body, headers, push.event === "start" ? null : "activity");
  }

  //? `slot` names what the phone shows one of at a time: sent again late, the older one would take the newer one's place.
  async #deliver(
    deviceToken: string,
    body: object,
    extraHeaders: Record<string, string>,
    slot: string | null,
  ): Promise<ApnsResult> {
    const payload = JSON.stringify(body);
    const headers = { "apns-topic": this.#credentials.bundleId, "apns-push-type": "alert", ...extraHeaders };
    const environments: ApnsEnvironment[] = this.#credentials.environment
      ? [this.#credentials.environment]
      : ["production", "sandbox"];
    const place = slot && `${deviceToken}:${slot}`;
    const mine = Symbol(place ?? "");
    if (place) this.#newestOf.set(place, mine);
    const isNewest = () => !place || this.#newestOf.get(place) === mine;
    let response: ApnsResponse = { status: 0, reason: "NotSent" };
    try {
      for (const environment of environments) {
        response = await this.#request(environment, deviceToken, payload, headers);
        for (const delayMs of this.#retryDelaysMs) {
          if (!response.isUnsent && !ApnsClient.busyStatuses.includes(response.status)) break;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          if (!isNewest()) break;
          response = await this.#request(environment, deviceToken, payload, headers);
        }
        if (response.status === 200) return { ok: true };
        if (response.reason !== "BadDeviceToken") break;
      }
      return { ok: false, status: response.status, reason: response.reason };
    } finally {
      if (place && isNewest()) this.#newestOf.delete(place);
    }
  }

  // The token will never be delivered to again, so its owner should stop storing it.
  //? One environment alone calls the token of a build for the other one bad as well, so there only a 410 tells.
  static isGone({ status, reason }: { status: number; reason: string }, asked?: ApnsEnvironment) {
    return status === 410 || (!asked && reason === "BadDeviceToken");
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
    const session = connect(this.#hosts[environment], undefined, () => {
      link.isOpened = true;
    });
    const link: ApnsLink = { session, isOpened: false, answeredAt: Date.now(), probe: null };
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
    if (this.#streamNum < ApnsClient.streamMaxNum) this.#streamNum += 1;
    else await new Promise<void>((resolve) => this.#waiters.push(resolve));
    try {
      const ask = async () =>
        await outsideCall("apns", async () => await this.#ask(environment, deviceToken, payload, headers), {
          outcomeOfAnswer: (response) => {
            if (response.status === 200 || ApnsClient.isGone(response)) return "ok";
            return response.reason === "Timeout" ? "timeout" : "failed";
          },
        });
      const response = await ask();
      return this.#renewRefusedToken(response) ? await ask() : response;
    } finally {
      const next = this.#waiters.shift();
      if (next) next();
      else this.#streamNum -= 1;
    }
  }

  async #ask(
    environment: ApnsEnvironment,
    deviceToken: string,
    payload: string,
    headers: Record<string, string>,
  ): Promise<ApnsResponse> {
    const link = await this.#liveLink(environment);
    let providerToken = "";
    return await new Promise((resolve) => {
      let status = 0;
      let text = "";
      const settle = (response: ApnsResponse) => {
        clearTimeout(timer);
        resolve(response);
      };
      const open = () => {
        providerToken = this.providerToken();
        return link.session.request({
          ":method": "POST",
          ":path": `/3/device/${deviceToken}`,
          authorization: `bearer ${providerToken}`,
          "content-type": "application/json",
          ...headers,
        });
      };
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
          settle({ status, reason: (JSON.parse(text) as { reason?: string }).reason ?? "Unknown", providerToken });
        } catch {
          settle({ status, reason: text || "Unknown" });
        }
      });
      request.on("error", (error) =>
        settle({
          status: 0,
          reason: error.message,
          isUnsent: !link.isOpened || ApnsClient.#isRefused(request.rstCode, error),
        }),
      );
      request.end(payload);
    });
  }
}
