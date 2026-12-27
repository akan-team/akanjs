import { type ClientHttp2Session, type ClientHttp2Stream, connect, constants } from "node:http2";
import { Err } from "../lib/dict";
import { FcmClient } from "./fcmClient";
import { GoogleAccessToken, type GoogleServiceAccount } from "./googleAccessToken.helper";

interface FcmAndroidOptions {
  ttl?: number;
  notification: {
    sound: string;
    defaultVibrateTimings: boolean;
    defaultSound: boolean;
    defaultLightSettings: boolean;
    imageUrl?: string;
    tag?: string;
    channelId?: string;
  };
}

export interface FcmPayload {
  // A push without one is silent.
  notification?: { title: string; body: string; imageUrl?: string };
  android?: Partial<FcmAndroidOptions> & { priority?: "normal" | "high"; collapseKey?: string };
  webpush?: {
    notification?: Record<string, unknown>;
    headers: Record<string, string>;
    /** Takes the place of the message's own `data` in a browser. */
    data?: Record<string, string>;
  };
  data?: Record<string, string>;
  /** What one phone's `data` holds besides. */
  dataOf?: (token: string) => Record<string, string>;
  fcmOptions?: { analyticsLabel?: string };
}

export interface FcmFailure {
  code: string;
  message?: string;
  retryAfterMs?: number;
}

export interface FcmSendResponse {
  success: boolean;
  error?: FcmFailure;
}

interface FcmLink {
  session: ClientHttp2Session;
  isOpened: boolean;
  answeredAt: number;
  isSilent: boolean;
}

interface FcmAnswer {
  status: number;
  retryAfter: string | undefined;
  text: string;
}

interface FcmErrorBody {
  error?: { status?: string; message?: string; details?: { "@type"?: string; errorCode?: string }[] };
}

export class FcmSender {
  static readonly origin = "https://fcm.googleapis.com";
  static readonly scope = "https://www.googleapis.com/auth/firebase.messaging";
  static readonly requestTimeoutMs = 15_000;
  // Google takes this many at once on one connection.
  static readonly streamMaxNum = 100;
  static readonly refusedKeyCode = "app/invalid-credential";
  //? https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode, by the names firebase-admin gives them.
  //? NOT_FOUND alone is not among them: it may as well mean the project, and a token named gone is deleted.
  static readonly codes: { [status: string]: string } = {
    UNREGISTERED: "messaging/registration-token-not-registered",
    INVALID_ARGUMENT: "messaging/invalid-argument",
    SENDER_ID_MISMATCH: "messaging/mismatched-credential",
    PERMISSION_DENIED: "messaging/mismatched-credential",
    QUOTA_EXCEEDED: "messaging/message-rate-exceeded",
    RESOURCE_EXHAUSTED: "messaging/message-rate-exceeded",
    THIRD_PARTY_AUTH_ERROR: "messaging/third-party-auth-error",
    UNAUTHENTICATED: "messaging/third-party-auth-error",
    UNAVAILABLE: "messaging/server-unavailable",
    INTERNAL: "messaging/internal-error",
  };
  //? What answers in front of FCM, a proxy or a load balancer, sends none of its JSON.
  static readonly codesOfStatus: { [status: number]: string } = {
    400: "messaging/invalid-argument",
    401: "messaging/authentication-error",
    403: "messaging/authentication-error",
    500: "messaging/internal-error",
    503: "messaging/server-unavailable",
  };
  static readonly webAddress = /^https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+$/i;
  readonly #path: string;
  readonly #accessToken: GoogleAccessToken;
  readonly #origin: string;
  readonly #requestTimeoutMs: number;

  constructor(
    account: GoogleServiceAccount & { project_id: string },
    {
      origin = FcmSender.origin as string,
      tokenUrl = GoogleAccessToken.url as string,
      requestTimeoutMs = FcmSender.requestTimeoutMs as number,
    } = {},
  ) {
    for (const field of ["project_id", "client_email"] as const)
      if (!account[field]) throw new Err("util.error.serviceAccountIncomplete", { field });
    this.#path = `/v1/projects/${account.project_id}/messages:send`;
    this.#accessToken = new GoogleAccessToken(account, FcmSender.scope, tokenUrl);
    this.#origin = origin;
    this.#requestTimeoutMs = requestTimeoutMs;
  }

  //? One request a phone, answered in the order of `tokens`. Never rejects: what failed for a phone is its answer.
  async send(tokens: string[], payload: FcmPayload): Promise<FcmSendResponse[]> {
    const failAll = (error: FcmFailure) => tokens.map((): FcmSendResponse => ({ success: false, error }));
    const imageUrl = payload.notification?.imageUrl;
    if (imageUrl !== undefined && !(FcmSender.webAddress.test(imageUrl) && URL.canParse(imageUrl)))
      return failAll({ code: "messaging/invalid-payload", message: "imageUrl is not a web address" });
    const access = await this.#accessToken.get();
    if (!("token" in access)) {
      const code = access.isRefused ? FcmSender.refusedKeyCode : FcmClient.unsentCode;
      return failAll({ code, message: `Google gave no access token: ${access.reason}` });
    }
    const message = FcmSender.messageOf(payload);
    const link = this.#connect();
    const responses: FcmSendResponse[] = [];
    const queue = tokens.entries();
    const messageTo = (token: string) =>
      payload.dataOf ? { ...message, data: { ...message.data, ...payload.dataOf(token) } } : message;
    const sendRest = async () => {
      for (const [idx, token] of queue)
        responses[idx] = await this.#ask(
          link,
          access.token,
          JSON.stringify({ message: { token, ...messageTo(token) } }),
        );
    };
    await Promise.all(Array.from({ length: Math.min(tokens.length, FcmSender.streamMaxNum) }, sendRest));
    link.session.close();
    return responses;
  }

  static messageOf({ notification, android, webpush, data, fcmOptions }: FcmPayload) {
    const { imageUrl, ...notice } = notification ?? {};
    return {
      android: android && FcmSender.#androidOf(android),
      data,
      notification: notification && { ...notice, image: imageUrl },
      webpush,
      fcmOptions,
    };
  }

  static #androidOf({ priority, ttl, collapseKey, notification }: NonNullable<FcmPayload["android"]>) {
    return {
      priority,
      ttl: ttl === undefined ? undefined : `${(ttl / 1_000).toFixed(ttl % 1_000 ? 9 : 0)}s`,
      collapse_key: collapseKey,
      notification: notification && FcmSender.#androidNoticeOf(notification),
    };
  }

  static #androidNoticeOf(notification: FcmAndroidOptions["notification"]) {
    const { imageUrl, channelId, defaultSound, defaultVibrateTimings, defaultLightSettings, ...rest } = notification;
    return {
      ...rest,
      image: imageUrl,
      channel_id: channelId,
      default_vibrate_timings: defaultVibrateTimings,
      default_sound: defaultSound,
      default_light_settings: defaultLightSettings,
    };
  }

  #connect() {
    const session = connect(this.#origin, undefined, () => {
      link.isOpened = true;
    });
    const link: FcmLink = { session, isOpened: false, answeredAt: 0, isSilent: false };
    //? Each request tells its own end; without a listener here the process would fall over the connection's.
    session.on("error", () => undefined);
    return link;
  }

  async #ask(link: FcmLink, accessToken: string, body: string): Promise<FcmSendResponse> {
    const { promise, resolve } = Promise.withResolvers<FcmSendResponse>();
    const lose = (code: string, message: string) => resolve({ success: false, error: { code, message } });
    if (link.isSilent) return { success: false, error: { code: FcmClient.unsentCode, message: "FCM fell silent" } };
    const askedAt = performance.now();
    let request: ClientHttp2Stream;
    try {
      request = link.session.request({
        ":method": "POST",
        ":path": this.#path,
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json;charset=utf-8",
      });
    } catch (error) {
      return { success: false, error: { code: FcmClient.unsentCode, message: String(error) } };
    }
    const timer = setTimeout(() => {
      if (link.answeredAt < askedAt) link.isSilent = true;
      lose(
        link.isOpened ? FcmClient.slowCode : FcmClient.unsentCode,
        `FCM said nothing for ${this.#requestTimeoutMs} ms`,
      );
      request.close(constants.NGHTTP2_CANCEL);
    }, this.#requestTimeoutMs);
    const answer: FcmAnswer = { status: 0, retryAfter: undefined, text: "" };
    request.setEncoding("utf8");
    request.on("response", (headers) => {
      link.answeredAt = performance.now();
      answer.status = Number(headers[":status"] ?? 0);
      answer.retryAfter = headers["retry-after"];
    });
    request.on("data", (chunk: string) => {
      answer.text += chunk;
    });
    request.on("end", () => {
      if (answer.status) resolve(this.#read(answer));
    });
    request.on("error", (error: NodeJS.ErrnoException) => {
      const isUnsent = !link.isOpened || FcmSender.#isRefused(request.rstCode, error);
      lose(isUnsent ? FcmClient.unsentCode : FcmClient.cutCode, error.message);
    });
    request.on("close", () => {
      const isUnsent = !link.isOpened || request.rstCode === constants.NGHTTP2_REFUSED_STREAM;
      lose(isUnsent ? FcmClient.unsentCode : FcmClient.cutCode, "the connection was closed");
    });
    request.end(body);
    return await promise.finally(() => clearTimeout(timer));
  }

  //? Both mean the stream was never processed (RFC 9113 8.7), so sending it again cannot notify a phone twice.
  static #isRefused(rstCode: number | undefined, error: NodeJS.ErrnoException) {
    return rstCode === constants.NGHTTP2_REFUSED_STREAM || error.code === "ERR_HTTP2_GOAWAY_SESSION";
  }

  #read({ status, retryAfter, text }: FcmAnswer): FcmSendResponse {
    if (status === 200) return { success: true };
    const error = FcmSender.#errorOf(text);
    const retryAfterMs = FcmSender.#retryAfterMsOf(retryAfter);
    const wait = retryAfterMs ? { retryAfterMs } : {};
    if (!error) {
      const code = FcmSender.codesOfStatus[status] ?? "messaging/unknown-error";
      return { success: false, error: { code, message: `status ${status} without FCM's JSON`, ...wait } };
    }
    const reason = error.details?.find((detail) => detail["@type"]?.endsWith("fcm.v1.FcmError"))?.errorCode;
    //? A web push whose own key was refused is a 401 as well, but names its reason.
    if (status === 401 && !reason) this.#accessToken.forget();
    const code = FcmSender.codes[reason ?? error.status ?? ""] ?? "messaging/unknown-error";
    return { success: false, error: { code, message: error.message, ...wait } };
  }

  static #errorOf(text: string) {
    try {
      return (JSON.parse(text) as FcmErrorBody).error;
    } catch {
      return undefined;
    }
  }

  static #retryAfterMsOf(value: string | undefined) {
    if (!value) return 0;
    const seconds = Number(value);
    return Math.max(0, Number.isNaN(seconds) ? new Date(value).getTime() - Date.now() || 0 : seconds * 1_000);
  }
}
