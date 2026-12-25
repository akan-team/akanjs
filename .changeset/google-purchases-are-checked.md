---
"akanjs": patch
---

The server can check an in-app purchase from Google Play too. Set `storePurchase: { google: { packageName, account } }` in
`env.server.*`, where `account` is the JSON key file of a service account, and `StorePurchaseApi.verify` answers the same
sale as for the App Store. A store that does not answer is `util.error.storeUnreachable` and says nothing about the
purchase, which stays unfinished and is sent again.

Call `finish(sale, { consume: true })` once the sale is stored. Google Play pays back what nobody told it about within three
days, and until now only the phone told it. If the call fails, the phone still does. The recipe _In-App Purchase_ sells in
both stores now.

`usePurchase` answers `"purchased"` for a purchase the server accepted, also when the store does not take the phone's own
last call. It threw before, although the buyer had paid and had the goods. A purchase left unfinished that way still comes back
at the next launch.
