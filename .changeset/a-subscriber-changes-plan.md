---
"akanjs": patch
"@akanjs/native": patch
---

A subscriber can move to another plan on Android.

- `iap.purchase({ productId, replaces: { transactionId, mode } })` names the subscription the new one takes the place of,
  and `usePurchase` takes it as `purchaseProduct(product, { offerToken, replaces })`. Without it Google Play sold the
  second plan beside the first and charged for both. `purchaseProduct(product, offerToken)` works as before.
- `mode` says when the plan starts and what is paid: `creditTime`, `chargeDifference`, `chargeFullPrice`,
  `chargeAtRenewal` or `startAtRenewal`, Google Play's replacement modes by what they do.
- On iOS a subscription group replaces the plan by itself and decides the time, so `mode` changes nothing there. A product
  of another group is refused with `INVALID_ARGS`, as the App Store would charge for both.
- An app from an earlier store build rejects the call with `UNSUPPORTED` and sells nothing. `iap.isSupported("changePlan")`
  tells beforehand, and those apps go on taking web updates.

This changes the iOS and Android shells, so it reaches phones with the next store build.

API-compatible: `purchaseProduct` takes an object where it took only the offer's token, and still takes the token.
