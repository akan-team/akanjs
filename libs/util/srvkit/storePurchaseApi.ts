import { type Dayjs, dayjs } from "akanjs/base";
import { StoreAccountId } from "akanjs/common";
import { adapt } from "akanjs/service";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";
import { AppleReceipt } from "./appleReceipt.helper";

export interface StorePurchaseOptions {
  /** The bundle id the app is sold under. Apple signs what it sold, so no secret goes here. */
  apple?: { bundleId: string };
}

export interface StoreSale {
  store: "apple";
  /** The store's own id of this purchase: under a unique index it is given out once. */
  key: string;
  /** The `key` of a subscription's first sale, which all its renewals repeat; its own `key` for any other sale. */
  originalKey: string;
  productId: string;
  quantity: number;
  /** What `usePurchase` got as `accountId`; `null` when the purchase was made without one. */
  accountId: string | null;
  /** `revoked` is what was paid back: a refund, or a subscription left early for a dearer one. */
  state: "purchased" | "expired" | "revoked";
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
    const transaction = await AppleReceipt.read(receipt).catch((error: unknown) => this.#refuse(String(error)));
    if (transaction.bundleId !== bundleId) return this.#refuse(`it was bought in ${transaction.bundleId}`);
    const { transactionId, productId, quantity = 1, purchaseDate, expiresDate } = transaction;
    const isPaidBack = !!transaction.revocationDate || !!transaction.isUpgraded;
    return {
      store: "apple",
      key: transactionId,
      originalKey: transaction.originalTransactionId ?? transactionId,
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
