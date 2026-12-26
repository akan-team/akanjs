import { type Dayjs, dayjs } from "akanjs/base";
import { StoreAccountId } from "akanjs/common";
import { adapt } from "akanjs/service";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";
import type { GooglePlay, GooglePlayOptions } from "./googlePlay.helper";
import type { GooglePushOptions } from "./googlePush.helper";
import { PreviewMode } from "./previewMode";

export interface StorePurchaseOptions {
  /** The bundle id the app is sold under. Apple signs what it sold, so no secret goes here. */
  apple?: { bundleId: string };
  /** Google Play is asked about each purchase, as the app's own service account. */
  google?: GooglePlayOptions & {
    /** Who calls when a sale changes: without it `StoreNotificationApi` takes no notification of Google Play. */
    push?: GooglePushOptions;
  };
}

export interface StoreSale {
  store: "apple" | "google";
  /**
   * One sale: under a unique index a product is given out once. A restored purchase has the same one. With a
   * subscription it opens something until `expiresAt` and stands for no payment: Google Play keeps it when a month is
   * renewed, and gives a new one at no charge to somebody who cancels and signs up again within a paid month.
   */
  key: string;
  /**
   * What all sales of one subscription share: of those the one with the latest `purchasedAt` that has come counts, since an
   * upgrade pays back the rest of what it replaced. The same as `key` for any other sale.
   */
  originalKey: string;
  /** The `key` of an older subscription this one took over on Google Play: end what that one opened. Else `null`. */
  replacesKey: string | null;
  productId: string;
  /**
   * The plan that takes over from `productId` at `expiresAt`, when the buyer moved to it on Google Play: open nothing of it
   * before. `null` for any other sale, and always for the App Store, whose receipt does not tell.
   */
  nextProductId: string | null;
  /** How many are paid for: what Google Play paid back of several is taken off. */
  quantity: number;
  /** What `usePurchase` got as `accountId`; `null` when the store knows none, as for a code redeemed in the store. */
  accountId: string | null;
  /**
   * `revoked` is what was paid back: a refund, or a subscription left early for a dearer one. An App Store receipt says
   * what held when it was signed.
   */
  state: "purchased" | "expired" | "revoked";
  /** From when it holds: a renewal may come up to a day before that. */
  purchasedAt: Dayjs;
  expiresAt: Dayjs | null;
  /** `sandbox` is TestFlight, a test account or a store's reviewer: nobody paid. */
  environment: "production" | "sandbox";
  /** When the store said so: of two answers about one `key` the later one holds, whichever comes first. */
  saidAt: Dayjs;
}

export class StorePurchaseApi extends adapt("storePurchaseApi", ({ env }) => ({
  apple: env((options: ModulesOptions) => options.storePurchase?.apple),
  google: env((options: ModulesOptions) => options.storePurchase?.google),
})) {
  #googlePlay?: GooglePlay;

  /** What the store says of the `platform` and `receipt` that `usePurchase` hands to `verify`. */
  async verify({ platform, receipt }: { platform: string; receipt: string }): Promise<StoreSale> {
    if (platform === "apple") return await this.#verifyApple(receipt);
    if (platform === "google") return await this.#verifyGoogle(receipt);
    throw new Err("util.error.receiptStoreUnsupported", { store: platform });
  }

  /**
   * Tells the store that a sale was given out: call it once the sale is stored, with `consume` for what can be bought
   * again. Google Play pays back what nobody told it about within three days. `false` when it could not be told, so keep
   * the answer with the sale and call it again. A sale that is paid back or over meanwhile needs no telling and answers
   * `true`. Apple is told by the phone alone.
   */
  async finish(
    sale: Pick<StoreSale, "key" | "productId" | "expiresAt"> & { store: string },
    { consume = false }: { consume?: boolean } = {},
  ): Promise<boolean> {
    if (sale.store === "apple") return true;
    if (sale.store !== "google") throw new Err("util.error.receiptStoreUnsupported", { store: sale.store });
    const googlePlay = await this.#requireGoogle();
    if (PreviewMode.isOn()) {
      this.logger.info(`Google Play is not told of a sale of ${sale.productId} in a preview`);
      return false;
    }
    try {
      await googlePlay.finish(sale, consume);
      return true;
    } catch (error) {
      this.logger.error(`Google Play was not told of a sale of ${sale.productId}: ${StorePurchaseApi.#whyOf(error)}`);
      return false;
    }
  }

  async #verifyApple(receipt: string): Promise<StoreSale> {
    const { bundleId } = this.#requireApple();
    const { AppleReceipt } = await import("./appleReceipt.helper");
    const refuse = (why: string) => this.#refuse("An App Store receipt", why);
    const transaction = await AppleReceipt.read(receipt).catch((error: unknown) => refuse(String(error)));
    if (transaction.bundleId !== bundleId) return refuse(`it was bought in ${transaction.bundleId}`);
    const { transactionId, productId, quantity = 1, purchaseDate, expiresDate } = transaction;
    //? Apple gives a restored purchase another `transactionId`; these two stay as they were when it was sold.
    const originalKey = transaction.originalTransactionId ?? transactionId;
    const isPaidBack = !!transaction.revocationDate || !!transaction.isUpgraded;
    return {
      store: "apple",
      key: expiresDate ? `${originalKey}:${transaction.webOrderLineItemId ?? expiresDate}` : originalKey,
      originalKey,
      replacesKey: null,
      productId,
      nextProductId: null,
      quantity,
      accountId: transaction.appAccountToken ? StoreAccountId.fromUuid(transaction.appAccountToken) : null,
      state: isPaidBack ? "revoked" : expiresDate && expiresDate <= Date.now() ? "expired" : "purchased",
      purchasedAt: dayjs(purchaseDate),
      expiresAt: expiresDate ? dayjs(expiresDate) : null,
      environment: transaction.environment === "Production" ? "production" : "sandbox",
      saidAt: dayjs(transaction.signedDate),
    };
  }

  async #verifyGoogle(receipt: string): Promise<StoreSale> {
    const googlePlay = await this.#requireGoogle();
    const refuse = (why: string) => this.#refuse("A Google Play purchase", why);
    //? Either would name another address: a URL drops a path segment of one dot, and climbs at two.
    if (/^\.{0,2}$/.test(receipt)) return refuse("it is not a purchase token");
    const saidAt = dayjs();
    const { body, refusal } = await googlePlay.read(receipt).catch((error: unknown) => {
      this.logger.error(`A Google Play purchase could not be checked: ${StorePurchaseApi.#whyOf(error)}`);
      throw error;
    });
    if (!body) return refuse(refusal);
    const { productIds, nextProductId, quantity, accountId, replacesKey, state, purchasedAt, expiresAt, isTest } = body;
    const [productId] = productIds;
    if (!productId) return refuse("it names no product");
    if (!purchasedAt) return refuse("nobody has paid for it");
    if (productIds.length > 1) {
      this.logger.warn(`A Google Play purchase was refused: it holds ${productIds.join(", ")} at once`);
      throw new Err("util.error.receiptHoldsSeveral");
    }
    return {
      store: "google",
      key: receipt,
      originalKey: receipt,
      replacesKey,
      productId,
      nextProductId,
      quantity,
      accountId,
      state,
      purchasedAt: dayjs(purchasedAt),
      expiresAt: expiresAt ? dayjs(expiresAt) : null,
      environment: isTest ? "sandbox" : "production",
      saidAt,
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

  async #requireGoogle() {
    if (!this.google)
      throw new Err("util.error.adaptorNotConfigured", {
        adaptor: "StorePurchaseApi",
        option: "storePurchase.google",
      });
    const { GooglePlay } = await import("./googlePlay.helper");
    return (this.#googlePlay ??= new GooglePlay(this.google));
  }

  #refuse(what: string, why: string): never {
    this.logger.warn(`${what} was refused: ${why}`);
    throw new Err("util.error.receiptInvalid");
  }

  static #whyOf(error: unknown) {
    return String(error instanceof Error ? (error.cause ?? error.message) : error);
  }
}
