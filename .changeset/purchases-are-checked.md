---
"akanjs": patch
---

The server can check an in-app purchase from the App Store. `StorePurchaseApi` in `libs/util` checks Apple's signature and
its certificates, and answers what was sold, to which account, and whether anybody paid. Set
`storePurchase: { apple: { bundleId } }` in `env.server.*`. The answer has a `key` that a restored purchase shares with the
sale it restores, and that a renewal does not. All sales of one subscription share their `originalKey`, and the newest of
them counts: Apple pays back the rest of what an upgrade replaced. Only a plan that waited for the renewal starts at the older
one's `expiresAt`. The recipe _In-App Purchase_ has a module that keeps the `key` and gives each purchase out once.

Two things to know before you sell. Whoever has your TestFlight build buys free of charge on your real server. Such a sale
says `environment: "sandbox"`, and the recipe's module gives an account ten of them in 30 days. And a refund after the
payout does not reach the server yet, so what was given stays.

`usePurchase` takes an `accountId`, such as the user's id, which the store signs into the receipt. The App Store only keeps a
UUID, so the hook turns an id into one, and `StorePurchaseApi` answers the id again. A server of your own can do the same
with `StoreAccountId.fromUuid` from `akanjs/common`.

Nothing changes for an app that sets neither. `iapVerify` in `ModulesOptions` never had a reader. It stays as an optional key,
so an env file that sets it still typechecks.

API-compatible: `NativePurchaseOptions` has an optional `accountId`, and `StoreAccountId` is new in `akanjs/common`.
