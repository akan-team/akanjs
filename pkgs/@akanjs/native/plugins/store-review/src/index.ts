import { definePlugin } from "../../../packages/core/src/index.ts";

/** @internal */
export interface StoreReviewResult {
  /** The store was asked. It never tells whether anybody left a review, and Apple's not even whether it showed a sheet. */
  asked: boolean;
}

/** @internal */
export interface StorePageOptions {
  /** The Store ID of the app in Microsoft's Partner Center, such as 9WZDNCRFHVJL. */
  productId: string;
}

/**
 * The store's own review sheet inside the app: StoreKit on iOS and macOS, StoreContext on Windows.
 *
 * Apple shows it at most three times in 365 days, always in a development build and never under
 * TestFlight, and asks not to call it from a button. A Mac app from the Mac App Store or built with
 * `--sandbox` and a Windows app from the Microsoft Store may ask; every other desktop app is
 * UNSUPPORTED. Android has a sheet only in a library of Google Play, the web and Linux have none:
 * UNSUPPORTED as well.
 *
 * @internal
 */
export interface StoreReviewApi {
  /**
   * `asked` is false while the app is not in front, where the sheet has no place to appear, and on
   * Windows when the Store could not be reached. Windows answers once the sheet is closed.
   */
  request(): Promise<StoreReviewResult>;
  /** Windows: opens the Store app where a review of `productId` is written. */
  openPage(options: StorePageOptions): Promise<void>;
}

/** @internal */
export const storeReview = definePlugin<StoreReviewApi>("store-review", { methods: ["request", "openPage"] });
