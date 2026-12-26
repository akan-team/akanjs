import { type Dayjs, dayjs } from "akanjs/base";
import { StoreAccountId } from "akanjs/common";
import { adapt } from "akanjs/service";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";

export interface StorePurchaseOptions {
  /** The bundle id the app is sold under. Apple signs what it sold, so no secret goes here. */
  apple?: { bundleId: string };
}

export interface StoreSale {
  store: "apple";
  /** One paid sale: a restored purchase has the same one, a renewal another. Under a unique index it is given out once. */
  key: string;
  /**
   * What all sales of one subscription share: of those the one with the latest `purchasedAt` that has come counts, since an
   * upgrade pays back the rest of what it replaced. The same as `key` for any other sale.
   */
  originalKey: string;
  productId: string;
  quantity: number;
  /** What `usePurchase` got as `accountId`; `null` when the purchase was made without one. */
  accountId: string | null;
  /**
   * `revoked` is what was paid back: a refund, or a subscription left early for a dearer one. An App Store receipt says
   * what held when it was signed.
   */
  state: "purchased" | "expired" | "revoked";
  /** From when it holds: a renewal may come up to a day before that. */
  purchasedAt: Dayjs;
  expiresAt: Dayjs | null;
  /** `sandbox` is TestFlight, a test account or Apple's reviewer: nobody paid. */
  environment: "production" | "sandbox";
}

export class StorePurchaseApi extends adapt("storePurchaseApi", ({ env }) => ({
  apple: env((options: ModulesOptions) => options.storePurchase?.apple),
})) {
  /** What the store says of the `platform` and `receipt` that `usePurchase` hands to `verify`. */
  async verify({ platform, receipt }: { platform: string; receipt: string }): Promise<StoreSale> {
    if (platform !== "apple") throw new Err("util.error.receiptStoreUnsupported", { store: platform });
    const { bundleId } = this.#requireApple();
    const { AppleReceipt } = await import("./appleReceipt.helper");
    const transaction = await AppleReceipt.read(receipt).catch((error: unknown) => this.#refuse(String(error)));
    if (transaction.bundleId !== bundleId) return this.#refuse(`it was bought in ${transaction.bundleId}`);
    const { transactionId, productId, quantity = 1, purchaseDate, expiresDate } = transaction;
    //? Apple gives a restored purchase another `transactionId`; these two stay as they were when it was sold.
    const originalKey = transaction.originalTransactionId ?? transactionId;
    const isPaidBack = !!transaction.revocationDate || !!transaction.isUpgraded;
    return {
      store: "apple",
      key: expiresDate ? `${originalKey}:${transaction.webOrderLineItemId ?? expiresDate}` : originalKey,
      originalKey,
      productId,
      quantity,
      accountId: transaction.appAccountToken ? StoreAccountId.fromUuid(transaction.appAccountToken) : null,
      state: isPaidBack ? "revoked" : expiresDate && expiresDate <= Date.now() ? "expired" : "purchased",
      purchasedAt: dayjs(purchaseDate),
      expiresAt: expiresDate ? dayjs(expiresDate) : null,
      environment: transaction.environment === "Production" ? "production" : "sandbox",
    };
  }
  #requireApple() {
    if (!this.apple)
      throw new Err("util.error.adaptorNotConfigured", {
        adaptor: "StorePurchaseApi",
        option: "storePurchase.apple",
      });
    return this.apple;
  }
  #refuse(why: string): never {
    this.logger.warn(`An App Store receipt was refused: ${why}`);
    throw new Err("util.error.receiptInvalid");
  }
}
