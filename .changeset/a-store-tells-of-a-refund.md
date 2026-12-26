---
"akanjs": patch
---

Your server hears of a refund, a renewal, and a cancelled or lapsed subscription from the App Store and Google Play. Until now a
refund after the payout did not reach it. `StoreNotificationApi` in `libs/util` takes the calls of both stores at one
address, and `read(req)` answers what happened, with the sale as `StorePurchaseApi.verify` answers it. A call that neither
store signed is refused with `util.error.notificationInvalid`.

The App Store needs no new setting on your server. For Google Play add `push` to the `google` settings of `storePurchase`,
with the `audience` and the `serviceAccount` of your Pub/Sub push subscription. The recipe _In-App Purchase_ says where to
enter the address in both stores.

A sale has a new field, `saidAt`: when the store said so. The module of the recipe keeps it, so that a late or repeated
notification changes nothing, and one refund takes the coins back once. If you have the module of 4.0.2, take over
`hear`, `held`, `openSale`, `settle` and the queries from the recipe, add `saidAt` and make `user` optional. The rows you
have need no migration.
