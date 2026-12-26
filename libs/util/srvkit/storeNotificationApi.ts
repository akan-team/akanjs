import { dayjs } from "akanjs/base";
import { adapt } from "akanjs/service";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";
import type { GooglePush } from "./googlePush.helper";
import { StorePurchaseApi, type StoreSale } from "./storePurchaseApi";

export interface StoreNotice {
  /**
   * What happened, to tell the buyer or to count: a late one may come after a newer one, so what somebody may use is
   * read from `sale`. `cancelled` turned the renewal off and `resumed` turned it on again, `revoked` is a refund and
   * `reinstated` one that was taken back.
   */
  event: "purchased" | "renewed" | "cancelled" | "resumed" | "expired" | "revoked" | "reinstated" | "other";
  /** What holds, as `StorePurchaseApi.verify` answers it. */
  sale: StoreSale;
}

type StoreEvent = StoreNotice["event"];

interface AppleNotification {
  notificationType?: string;
  subtype?: string;
  signedDate: number;
  data?: {
    bundleId?: string;
    environment?: string;
    signedTransactionInfo?: string;
    signedRenewalInfo?: string;
  };
}

interface AppleRenewal {
  signedDate: number;
  originalTransactionId?: string;
  gracePeriodExpiresDate?: number;
}

interface PlayNotification {
  packageName?: string;
  subscriptionNotification?: { notificationType?: number; purchaseToken?: string };
  oneTimeProductNotification?: { notificationType?: number; purchaseToken?: string };
  voidedPurchaseNotification?: { purchaseToken?: string; productType?: number; refundType?: number };
  testNotification?: object;
}

export class StoreNotificationApi extends adapt("storeNotificationApi", ({ env, plug }) => ({
  apple: env((options: ModulesOptions) => options.storePurchase?.apple),
  google: env((options: ModulesOptions) => options.storePurchase?.google),
  storePurchaseApi: plug(StorePurchaseApi),
})) {
  //? One of Apple's is about 20 KB: three signed parts, each with its three certificates.
  static readonly maxBytes = 128 * 1024;
  //? https://developer.apple.com/documentation/appstoreservernotifications/notificationtype
  static readonly #appleEvents: { [type: string]: StoreEvent | undefined } = {
    ONE_TIME_CHARGE: "purchased",
    SUBSCRIBED: "purchased",
    DID_RENEW: "renewed",
    "DID_CHANGE_RENEWAL_STATUS.AUTO_RENEW_DISABLED": "cancelled",
    "DID_CHANGE_RENEWAL_STATUS.AUTO_RENEW_ENABLED": "resumed",
    EXPIRED: "expired",
    GRACE_PERIOD_EXPIRED: "expired",
    REFUND: "revoked",
    REVOKE: "revoked",
    REFUND_REVERSED: "reinstated",
  };
  //? https://developer.android.com/google/play/billing/rtdn-reference
  static readonly #subscriptionEvents: { [type: number]: StoreEvent | undefined } = {
    1: "renewed",
    2: "renewed",
    3: "cancelled",
    4: "purchased",
    5: "expired",
    7: "resumed",
    10: "expired",
    12: "revoked",
    13: "expired",
  };
  static readonly #productEvents: { [type: number]: StoreEvent | undefined } = {
    1: "purchased",
    2: "revoked",
    3: "purchased",
  };
  #googlePush?: GooglePush;

  /**
   * What a call of the App Store or of Google Play says about a sale, once it is known to be theirs; both may call one
   * address. `null` for one that is theirs and names no sale to act on, such as a test. Whatever this throws has to
   * leave the endpoint as an error, since the store sends the notification again then.
   */
  async read(req: Request): Promise<StoreNotice | null> {
    const [, token] = /^Bearer (\S+)$/i.exec(req.headers.get("authorization") ?? "") ?? [];
    if (!token) return await this.#readApple(await this.#bodyOf<{ signedPayload?: unknown }>(req));
    await this.#verifyGoogle(token);
    return await this.#readGoogle(await this.#bodyOf<{ message?: { data?: unknown } }>(req));
  }

  async #readApple({ signedPayload }: { signedPayload?: unknown }): Promise<StoreNotice | null> {
    if (typeof signedPayload !== "string") return this.#refuse("it has neither Apple's payload nor Google's token");
    if (!this.apple) throw StoreNotificationApi.#missing("storePurchase.apple");
    const { AppleReceipt } = await import("./appleReceipt.helper");
    const { notificationType, subtype, data } = await AppleReceipt.open<AppleNotification>(signedPayload).catch(
      (error: unknown) => this.#refuse(String(error)),
    );
    //? A receipt is signed with the same key, and any buyer holds one.
    if (!notificationType) return this.#refuse("it is no notification");
    if (data && data.bundleId !== this.apple.bundleId) return this.#refuse(`it is about the app ${data.bundleId}`);
    if (!data?.signedTransactionInfo) {
      this.logger.info(`The App Store sent a notification without a sale: ${notificationType}`);
      return null;
    }
    const receipt = data.signedTransactionInfo;
    const sale = await this.storePurchaseApi.verify({ platform: "apple", receipt });
    if ((data.environment === "Production") !== (sale.environment === "production"))
      return this.#refuse("it and its sale are of different environments");
    const events = StoreNotificationApi.#appleEvents;
    const event = events[`${notificationType}.${subtype}`] ?? events[notificationType] ?? "other";
    if (sale.state !== "expired" || !data.signedRenewalInfo) return { event, sale };
    const renewal = await AppleReceipt.open<AppleRenewal>(data.signedRenewalInfo);
    const { gracePeriodExpiresDate: graceUntil = 0 } = renewal;
    if (graceUntil <= Date.now() || renewal.originalTransactionId !== sale.originalKey) return { event, sale };
    return { event, sale: { ...sale, state: "purchased", expiresAt: dayjs(graceUntil) } };
  }

  async #verifyGoogle(token: string) {
    if (!this.google?.push) throw StoreNotificationApi.#missing("storePurchase.google.push");
    const { GooglePush } = await import("./googlePush.helper");
    this.#googlePush ??= new GooglePush(this.google.push);
    await this.#googlePush.verify(token).catch((error: unknown) => {
      if (!Err.is(error, "util.error.storeUnreachable")) return this.#refuse(String(error));
      this.logger.error(`A notification of Google Play could not be checked: ${String(error.cause)}`);
      throw error;
    });
  }

  async #readGoogle({ message }: { message?: { data?: unknown } }): Promise<StoreNotice | null> {
    const notification = StoreNotificationApi.#parse<PlayNotification>(
      Buffer.from(String(message?.data ?? ""), "base64").toString(),
    );
    const { subscriptionNotification, oneTimeProductNotification, voidedPurchaseNotification } = notification ?? {};
    const receipt = (subscriptionNotification ?? oneTimeProductNotification ?? voidedPurchaseNotification)
      ?.purchaseToken;
    //? Answered with a yes, since Google would send the same again for days.
    if (typeof receipt !== "string" || notification?.packageName !== this.google?.packageName) {
      const what = notification?.testNotification ? "a test" : "one without a sale of this app";
      this.logger.info(`Google Play sent a notification: ${what}`);
      return null;
    }
    const sale = await this.storePurchaseApi.verify({ platform: "google", receipt }).catch((error: unknown) => {
      if (Err.is(error, "util.error.receiptInvalid", "util.error.receiptHoldsSeveral")) return null;
      throw error;
    });
    if (!sale) return null;
    if (subscriptionNotification) {
      const { notificationType = 0 } = subscriptionNotification;
      return { event: StoreNotificationApi.#subscriptionEvents[notificationType] ?? "other", sale };
    }
    if (oneTimeProductNotification) {
      const { notificationType = 0 } = oneTimeProductNotification;
      return { event: StoreNotificationApi.#productEvents[notificationType] ?? "other", sale };
    }
    //? 2 is a one-time product and 1 a refund in full: Google may still call the purchase paid when only money went back.
    const isPaidBack = voidedPurchaseNotification?.productType === 2 && voidedPurchaseNotification.refundType === 1;
    return { event: "revoked", sale: isPaidBack ? { ...sale, state: "revoked" } : sale };
  }

  async #bodyOf<Body extends object>(req: Request): Promise<Body> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of req.body ?? []) {
      size += chunk.byteLength;
      if (size > StoreNotificationApi.maxBytes) return this.#refuse("it is too long");
      chunks.push(chunk);
    }
    return StoreNotificationApi.#parse<Body>(Buffer.concat(chunks).toString()) ?? this.#refuse("it is no JSON");
  }

  static #parse<Body extends object>(text: string): Body | null {
    try {
      const body: unknown = JSON.parse(text);
      return typeof body === "object" ? (body as Body | null) : null;
    } catch {
      return null; // whatever a stranger wrote
    }
  }

  #refuse(why: string): never {
    this.logger.warn(`A store notification was refused: ${why}`);
    throw new Err("util.error.notificationInvalid");
  }

  static #missing(option: string) {
    return new Err("util.error.adaptorNotConfigured", { adaptor: "StoreNotificationApi", option });
  }
}
