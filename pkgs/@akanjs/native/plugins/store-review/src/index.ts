import { definePlugin } from "../../../packages/core/src/index.ts";

/** @internal */
export interface StoreReviewResult {
  /** The App Store was asked. It never tells whether the sheet was shown, or what came of it. */
  asked: boolean;
}

/**
 * The store's own review sheet inside the app: StoreKit's AppStore.requestReview on iOS.
 *
 * Apple shows it at most three times in 365 days, always in a development build and never under
 * TestFlight, and asks not to call it from a button. Android has it only in a library of Google Play,
 * Windows only for apps from the Microsoft Store, macOS only for apps from the Mac App Store; the web
 * and Linux have none. UNSUPPORTED on all of these.
 *
 * @internal
 */
export interface StoreReviewApi {
  /** `asked` is false while the app is not in front, where the sheet has no place to appear. */
  request(): Promise<StoreReviewResult>;
}

/** @internal */
export const storeReview = definePlugin<StoreReviewApi>("store-review", { methods: ["request"] });
