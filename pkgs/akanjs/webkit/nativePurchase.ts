"use client";
import type { IapTransaction } from "akanjs/client/native";
import { WebkitError } from "./webkitError";

//? Loaded on first use: a static import puts @akanjs/native/core on every web page that renders `usePurchase`.
export const loadIap = () => import("akanjs/client/native/iap");
const appInfo = async () => await (await import("akanjs/client/native/app")).app.getInfo();

export type PurchaseProductType = "consumable" | "nonConsumable" | "subscription";

export interface PurchaseProductInfo {
  id: string;
  type: PurchaseProductType;
}

//* What the verification server (another repo) reads under `data`: iOS sends the transaction's JWS alone (App Store
//* Server API, no appReceipt and no accountId), Android the purchase token with its package name (Play Developer API).
export interface BillingVerification {
  platform: "apple" | "google";
  packageName: string;
  productId: string;
  receipt: string;
  transactionId: string;
}

export type PurchaseCallback = (transaction: IapTransaction, verified: unknown) => void | Promise<void>;

/** The app's own check; the store's raw proof is also on `transaction.verification`. */
export type BillingVerifier = (data: BillingVerification, transaction: IapTransaction) => Promise<unknown>;

export interface NativePurchaseOptions {
  productInfo: PurchaseProductInfo[];
  /** The verification server's origin; it answers `POST <url>/billing/verifyBilling`. Unused with `verify`. */
  url?: string;
  /** Verifies instead of the POST: what it resolves reaches onPay/onSubscribe, and `null`, `undefined` or `false` refuses. */
  verify?: BillingVerifier;
  onPay?: PurchaseCallback;
  onSubscribe?: PurchaseCallback;
  /** Whose purchase it is, such as the user's id. The store signs it into the receipt, so the server can compare. */
  accountId?: string | null;
}

export type SettleResult = "finished" | "unverified" | "skipped";

/** One transaction's way from the store to the app: verified by the server, handed to the app, then finished. */
export class NativePurchase {
  //? A transaction can reach the page twice at launch (getUnfinished and a "transaction" event), and crediting it twice
  //? is a real loss; every hook on the page shares the ids already taken.
  static readonly #claimed = new Set<string>();
  static readonly #handedOver = new Set<string>();

  constructor(readonly options: NativePurchaseOptions) {}

  //? An unknown product is acknowledged, never consumed: consuming what the person owns for good would take it away.
  typeOf(productId: string): PurchaseProductType {
    return this.options.productInfo.find(({ id }) => id === productId)?.type ?? "nonConsumable";
  }

  async verificationOf({ id, productId, verification }: IapTransaction): Promise<BillingVerification | null> {
    if (verification.jws)
      return {
        platform: "apple",
        packageName: (await appInfo()).id,
        productId,
        receipt: verification.jws,
        transactionId: id,
      };
    if (verification.purchaseToken)
      return {
        platform: "google",
        packageName: verification.packageName ?? (await appInfo()).id,
        productId,
        receipt: verification.purchaseToken,
        transactionId: verification.orderId ?? id,
      };
    return null;
  }

  async verify(transaction: IapTransaction): Promise<{ ok: true; body: unknown } | { ok: false }> {
    const data = await this.verificationOf(transaction);
    if (!data) return { ok: false };
    if (this.options.verify) {
      const body = await this.options.verify(data, transaction);
      return body === null || body === undefined || body === false ? { ok: false } : { ok: true, body };
    }
    if (!this.options.url)
      throw new WebkitError("purchaseNotConfigured", "usePurchase needs `verify` or the verification server's `url`");
    const res = await fetch(`${this.options.url.replace(/\/$/, "")}/billing/verifyBilling`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    });
    if (!res.ok) return { ok: false };
    return { ok: true, body: await res.json().catch(() => null) };
  }

  //? Finished only once the server accepted it and the app took it: an unfinished purchase comes back (iOS at the next
  //? launch, Google refunds it after three days), which is what a refused verification or a failed callback should get.
  async settle(transaction: IapTransaction): Promise<SettleResult> {
    if (transaction.state !== "purchased" || NativePurchase.#claimed.has(transaction.id)) return "skipped";
    NativePurchase.#claimed.add(transaction.id);
    try {
      const type = this.typeOf(transaction.productId);
      if (!NativePurchase.#handedOver.has(transaction.id)) {
        const verified = await this.verify(transaction);
        if (!verified.ok) {
          NativePurchase.#claimed.delete(transaction.id);
          return "unverified";
        }
        await (type === "subscription" ? this.options.onSubscribe : this.options.onPay)?.(transaction, verified.body);
        NativePurchase.#handedOver.add(transaction.id);
      }
      const { iap } = await loadIap();
      //? Accepted and handed over, so a store that refuses this call is no error to the buyer: the server may have told
      //? Google Play first, and what is still unfinished comes back, only to be finished.
      await iap
        .finish({ transactionId: transaction.id, consume: type === "consumable" })
        .catch(() => NativePurchase.#claimed.delete(transaction.id));
      return "finished";
    } catch (error) {
      NativePurchase.#claimed.delete(transaction.id);
      throw error;
    }
  }
}
