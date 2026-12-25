import { importPKCS8, SignJWT } from "jose";
import { Err } from "../lib/dict";
import type { GoogleAccount } from "../lib/option";

export interface GooglePlayOptions {
  packageName: string;
  /** The JSON key file of a service account that may view and manage orders in the Play Console. */
  account: Pick<GoogleAccount, "client_email" | "private_key"> & Partial<GoogleAccount>;
}

export interface GooglePlayPurchase {
  /** What the buyer holds now: more than one when several were bought in one purchase. */
  productIds: (string | undefined)[];
  /** The plan that starts at the renewal. */
  nextProductId: string | null;
  quantity: number;
  accountId: string | null;
  replacesKey: string | null;
  state: "purchased" | "expired" | "revoked";
  /** Missing until somebody has paid. */
  purchasedAt?: string;
  /** Only a subscription ends. */
  expiresAt?: string;
  isTest: boolean;
  isAcknowledged: boolean;
  isConsumed: boolean;
}

interface ProductDto {
  productLineItem?: {
    productId?: string;
    productOfferDetails?: { quantity?: number; refundableQuantity?: number; consumptionState?: string };
  }[];
  purchaseStateContext?: { purchaseState?: string };
  purchaseCompletionTime?: string;
  obfuscatedExternalAccountId?: string;
  acknowledgementState?: string;
  testPurchaseContext?: object;
}

interface SubscriptionItem {
  productId?: string;
  /** Missing until the item is the buyer's. */
  expiryTime?: string;
  deferredItemReplacement?: { productId?: string };
}

interface SubscriptionDto {
  lineItems?: SubscriptionItem[];
  subscriptionState?: string;
  startTime?: string;
  linkedPurchaseToken?: string;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  /** Only for one that was taken up again in the Play Store, until it is acknowledged. */
  outOfAppPurchaseContext?: { expiredExternalAccountIdentifiers?: { obfuscatedExternalAccountId?: string } };
  acknowledgementState?: string;
  testPurchase?: object;
}

/** `refusal` is about this purchase alone: Google does not know it. */
export type GooglePlayAnswer<T> = { body: T; refusal?: undefined } | { body?: undefined; refusal: string };

/** Purchases of one app, read from and settled with the Google Play Developer API as its service account. */
export class GooglePlay {
  static readonly #api = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
  static readonly #scope = "https://www.googleapis.com/auth/androidpublisher";
  static readonly #tokenUrl = "https://oauth2.googleapis.com/token";
  static readonly #timeoutMs = 10_000;
  static readonly #acknowledged = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
  //? A token of another app or kind, or one Google let go of 60 days after a subscription ended. Every other failure is
  //? Google's or the service account's.
  static readonly #refusals = [400, 404, 409, 410];
  #session?: Promise<{ token: string; until: number }>;

  constructor(readonly options: GooglePlayOptions) {}

  async read(token: string): Promise<GooglePlayAnswer<GooglePlayPurchase>> {
    //? A token does not tell which of the two it is for, and each address only knows its own.
    const path = `tokens/${encodeURIComponent(token)}`;
    const [product, subscription] = await Promise.allSettled([
      this.#ask<ProductDto>("GET", `productsv2/${path}`),
      this.#ask<SubscriptionDto>("GET", `subscriptionsv2/${path}`),
    ]);
    if (product.status === "fulfilled" && product.value.body)
      return { body: GooglePlay.#ofProduct(product.value.body) };
    if (subscription.status === "fulfilled" && subscription.value.body)
      return { body: GooglePlay.#ofSubscription(subscription.value.body) };
    if (product.status === "rejected") throw product.reason;
    if (subscription.status === "rejected") throw subscription.reason;
    return { refusal: `${product.value.refusal} and ${subscription.value.refusal}` };
  }

  async finish(sale: { key: string; productId: string; expiresAt: unknown }, consume: boolean): Promise<void> {
    const [kind, act] = sale.expiresAt
      ? ["subscriptions", "acknowledge"]
      : ["products", consume ? "consume" : "acknowledge"];
    const path = `${kind}/${encodeURIComponent(sale.productId)}/tokens/${encodeURIComponent(sale.key)}:${act}`;
    const { refusal } = await this.#ask("POST", path);
    if (!refusal) return;
    //? The phone may have been quicker, and what is done already cannot be done again.
    const { body: purchase } = await this.read(sale.key);
    if (act === "consume" ? purchase?.isConsumed : purchase?.isAcknowledged) return;
    //? A sale may be handed over without its end, or name a plan that another one took over at the renewal since.
    const [productId = sale.productId] = purchase?.productIds ?? [];
    if (purchase?.expiresAt && (!sale.expiresAt || productId !== sale.productId))
      return await this.finish({ ...sale, productId, expiresAt: purchase.expiresAt }, false);
    //? Paid back or over, so there is nothing left that Google would have to hear.
    if (purchase && purchase.state !== "purchased") return;
    throw GooglePlay.#unreachable(refusal);
  }

  static #ofProduct(product: ProductDto): GooglePlayPurchase {
    const items = product.productLineItem ?? [];
    const { quantity = 1, refundableQuantity, consumptionState } = items[0]?.productOfferDetails ?? {};
    //? A refund that leaves the goods with the buyer keeps the purchase as it was, with nothing left to pay back.
    const isPaid = product.purchaseStateContext?.purchaseState === "PURCHASED" && refundableQuantity !== 0;
    return {
      productIds: items.map(({ productId }) => productId),
      nextProductId: null,
      quantity: refundableQuantity || quantity,
      accountId: product.obfuscatedExternalAccountId ?? null,
      replacesKey: null,
      state: isPaid ? "purchased" : "revoked",
      purchasedAt: product.purchaseCompletionTime,
      isTest: !!product.testPurchaseContext,
      isAcknowledged: product.acknowledgementState === GooglePlay.#acknowledged,
      isConsumed: consumptionState === "CONSUMPTION_STATE_CONSUMED",
    };
  }

  static #ofSubscription(subscription: SubscriptionDto): GooglePlayPurchase {
    const { lineItems = [], subscriptionState = "", startTime } = subscription;
    const endOf = ({ expiryTime }: SubscriptionItem) => Date.parse(expiryTime ?? "") || 0;
    //? One purchase lists the plan that ran out, the one that runs, and the one that starts at the renewal, without an end.
    const running = lineItems.filter((item) => endOf(item) > Date.now());
    const items = running.length ? running : lineItems.toSorted((a, b) => endOf(b) - endOf(a)).slice(0, 1);
    const [{ productId, expiryTime, deferredItemReplacement } = {}] = items;
    const isRenewing = ["SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"].includes(subscriptionState);
    //? A cancelled one was paid for until its last day; paused, on hold or given back, it reads as expired.
    const isOpen = isRenewing || (subscriptionState === "SUBSCRIPTION_STATE_CANCELED" && running.length > 0);
    //? Google's pages disagree on whether a change that waits for the renewal has a `startTime`, and it is paid either way.
    const purchasedAt = startTime ?? (isOpen ? new Date().toISOString() : undefined);
    const next = isRenewing ? deferredItemReplacement?.productId : undefined;
    const { externalAccountIdentifiers: buyer, outOfAppPurchaseContext: again } = subscription;
    return {
      productIds: items.map((item) => item.productId),
      nextProductId: next && next !== productId ? next : null,
      quantity: 1,
      accountId:
        buyer?.obfuscatedExternalAccountId ??
        again?.expiredExternalAccountIdentifiers?.obfuscatedExternalAccountId ??
        null,
      replacesKey: subscription.linkedPurchaseToken ?? null,
      state: isOpen ? "purchased" : "expired",
      purchasedAt,
      expiresAt: expiryTime ?? purchasedAt,
      isTest: !!subscription.testPurchase,
      isAcknowledged: subscription.acknowledgementState === GooglePlay.#acknowledged,
      isConsumed: false,
    };
  }

  async #ask<T>(method: "GET" | "POST", path: string, isSecondTry = false): Promise<GooglePlayAnswer<T>> {
    const url = `${GooglePlay.#api}/${encodeURIComponent(this.options.packageName)}/purchases/${path}`;
    const headers = { Authorization: `Bearer ${await this.#accessToken()}` };
    const { status, body } = await GooglePlay.#send(url, { method, headers });
    if (status === 401 && !isSecondTry) {
      this.#session = undefined;
      return await this.#ask<T>(method, path, true);
    }
    const { error } = (body ?? {}) as { error?: { status?: string; errors?: { reason?: string }[] } };
    const words = [status, error?.errors?.[0]?.reason ?? error?.status].filter(Boolean).join(" ");
    if (GooglePlay.#refusals.includes(status)) return { refusal: `Google answered ${words}` };
    if (status !== 200 && status !== 204) throw GooglePlay.#unreachable(`Google answered ${words}`);
    if (!body && method === "GET") throw GooglePlay.#unreachable("Google's answer could not be read");
    return { body: (body ?? {}) as T };
  }

  async #accessToken(): Promise<string> {
    const session = (this.#session ??= this.#signIn());
    const forget = () => {
      if (this.#session === session) this.#session = undefined;
    };
    const { token, until } = await session.catch((error: unknown) => {
      forget();
      throw error;
    });
    if (Date.now() < until) return token;
    forget();
    return await this.#accessToken();
  }

  async #signIn() {
    const { client_email, private_key } = this.options.account;
    const assertion = await importPKCS8(private_key.replace(/\\n/g, "\n"), "RS256")
      .then(
        async (key) =>
          await new SignJWT({ scope: GooglePlay.#scope })
            .setProtectedHeader({ alg: "RS256", typ: "JWT" })
            .setIssuer(client_email)
            .setAudience(GooglePlay.#tokenUrl)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(key),
      )
      .catch(() => {
        throw GooglePlay.#unreachable("the service account's private key cannot be read");
      });
    const { status, body } = await GooglePlay.#send(GooglePlay.#tokenUrl, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    });
    const {
      access_token,
      expires_in = 3600,
      error,
    } = (body ?? {}) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!access_token)
      throw GooglePlay.#unreachable(`Google refused the service account: ${[status, error].filter(Boolean).join(" ")}`);
    return { token: access_token, until: Date.now() + expires_in * 900 };
  }

  static async #send(url: string, init: RequestInit) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(GooglePlay.#timeoutMs) });
      return { status: response.status, body: (await response.json().catch(() => null)) as unknown };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw GooglePlay.#unreachable(`Google did not answer (${why})`);
    }
  }

  static #unreachable(cause: string) {
    return Object.assign(new Err("util.error.storeUnreachable"), { cause });
  }
}
