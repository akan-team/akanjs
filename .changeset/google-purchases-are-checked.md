---
"akanjs": patch
---

The server can check an in-app purchase from Google Play too. Set `storePurchase: { google: { packageName, account } }` in
`env.server.*`, where `account` is the JSON key file of a service account, and `StorePurchaseApi.verify` answers the same
sale as for the App Store. A store that does not answer is `util.error.storeUnreachable` and says nothing about the
purchase, which stays unfinished and is sent again.

Call `finish(sale, { consume: true })` once the sale is stored. Google Play pays back what nobody told it about within three
days, and until now only the phone told it. Keep the answer with the sale: `false` means that Google could not be told. The
recipe _In-App Purchase_ sells in both stores now, and its module tells Google again every ten minutes until it knows.

Use the sale of a subscription to open something until `expiresAt`, not to give coins. On Google Play a renewal keeps the
`key`, and somebody who cancels and signs up again within a paid month gets a new one at no charge. So write `productId`,
`state` and `expiresAt` of every answer into the row you have, and ask again once `expiresAt` has passed: the recipe's module
does both, and its `planOf` answers the plan a member may use now. A subscription that took over an older one names the
older one's `key` as `replacesKey`: end what that one opened. A plan change that waits for the renewal names the plan to
come as `nextProductId`. A purchase of several products at once is refused with `util.error.receiptHoldsSeveral`.

To move a subscriber to another plan on Google Play, name the old subscription in `replaces`. Bought without it, the new
plan starts beside the first one and both are charged.

`usePurchase` answers `"purchased"` for a purchase the server accepted, also when the store does not take the phone's own
last call. It threw before, although the buyer had paid and had the goods. A purchase left unfinished that way still comes back,
and `verify` and `onPay` do not run for it a second time while the app is open.
