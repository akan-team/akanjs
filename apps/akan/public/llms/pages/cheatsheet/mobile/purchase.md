# In-App Purchase

- Source: /cheatsheet/mobile/purchase
- Mirror: /llms/pages/cheatsheet/mobile/purchase.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- In-App Purchase (#overview)
- What The Store Signed (#check)
- Give It Out Once (#once)
- Sell It In The App (#app)

## Content

### In-App Purchase

`usePurchase` sells in the app, and your server decides whether a purchase counts: `StorePurchaseApi.verify` answers what the store signed, and a unique index gives it out once.

The example sells coins on iOS. It assumes a `wallet` module whose service has `addCoins(userId, count)`.

### What The Store Signed

Name the bundle id your app is sold under in `env.server.*`. A receipt of another app is refused:

**apps/myapp/env/env.server.debug.ts**

```ts
export const env = {
  // ...the other settings
  storePurchase: { apple: { bundleId: "com.myapp.app" } },
};
```

`StorePurchaseApi` from `@libs/util/srvkit` checks the receipt and answers the sale. One that does not check out throws `util.error.receiptInvalid`:

Field

- key: The store's own id of this sale. Keep it once, and nothing is given out twice.

- productId, quantity: What was sold, and how many.

- accountId: The `accountId` the app gave `usePurchase`, or `null` when it gave none.

- state: `"purchased"`, `"expired"` for a subscription that ran out, `"revoked"` after a refund.

- purchasedAt, expiresAt: When it was bought, and when a subscription ends. `expiresAt` is `null` for the rest.

- environment: `"production"`, or `"sandbox"` when nobody paid.

Nothing is asked of Apple.

The receipt carries Apple's signature and its certificates, and the check runs on your server. There is no key to keep.

Sandbox purchases pass.

Apple's reviewers and TestFlight buy without paying, against your real server. Give them what they bought, and leave these rows out of your revenue.

Xcode's own store is refused.

A StoreKit configuration file signs with a key of your Mac. Test with a sandbox account instead.

Google Play is not checked yet.

A receipt from Android is refused with `util.error.receiptStoreUnsupported`. Ask Google's Play Developer API yourself for those.

### Give It Out Once

Make a module for the sales with `akan create-module purchase myapp`. Nobody opens these rows, so `Purchase.Util.tsx` is the only screen file to keep:

**apps/myapp/lib/purchase/purchase.constant.ts**

```ts
import { ID, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class PurchaseInput extends via((field) => ({
  user: field(ID, { ref: "user" }),
  store: field(String),
  key: field(String), // the store's own id of the sale
  productId: field(String),
  quantity: field(Int),
  environment: field(String), // "sandbox" when nobody paid
})) {}

export class PurchaseObject extends via(PurchaseInput, (field) => ({})) {}

export class LightPurchase extends via(PurchaseObject, ["productId", "quantity"] as const, (resolve) => ({})) {}

export class Purchase extends via(PurchaseObject, LightPurchase, (resolve) => ({})) {}

export class PurchaseInsight extends via(Purchase, (field) => ({})) {}
```

**apps/myapp/lib/purchase/purchase.document.ts**

```ts
import { by, from, into, type SchemaOf } from "akanjs/document";

import * as cnst from "../cnst";

export class PurchaseFilter extends from(cnst.Purchase, (filter) => ({
  query: {},
  sort: {},
})) {}

export class Purchase extends by(cnst.Purchase) {}

export class PurchaseModel extends into(Purchase, PurchaseFilter, cnst.purchase, () => ({})) {
  static override _onSchema(schema: SchemaOf<PurchaseModel, Purchase>) {
    schema.index({ store: 1, key: 1 }, { unique: true });
  }
  async isOwnedBy(userId: string, { store, key }: { store: string; key: string }) {
    return !!(await this.Purchase.findOne({ user: userId, store, key }));
  }
}
```

The service writes the row and gives the coins in one transaction. `otherAccount` and `unknownProduct` go in the `.error({})` of the module's dictionary:

**apps/myapp/lib/purchase/purchase.service.ts**

```ts
import { StorePurchaseApi } from "@libs/util/srvkit";
import { AkanError } from "akanjs/base";
import { serve } from "akanjs/service";

import * as db from "../db";
import { Err } from "../dict";
import type * as srv from "../srv";

const coinsOf: { [productId: string]: number | undefined } = { coins_100: 100, coins_500: 500 };

export class PurchaseService extends serve(db.purchase, ({ service, plug }) => ({
  walletService: service<srv.WalletService>(),
  storePurchaseApi: plug(StorePurchaseApi),
})) {
  async redeem(userId: string, platform: string, receipt: string) {
    const sale = await this.storePurchaseApi.verify({ platform, receipt });
    const { store, key, productId, quantity, environment, accountId, state } = sale;
    if (accountId && accountId !== userId) throw new Err("purchase.error.otherAccount");
    if (state !== "purchased") return false;
    const coins = coinsOf[productId];
    if (!coins) throw new Err("purchase.error.unknownProduct");
    try {
      await this.transaction(async () => {
        await this.createPurchase({ user: userId, store, key, productId, quantity, environment });
        await this.walletService.addCoins(userId, coins * quantity);
      });
      return true;
    } catch (error) {
      if (!AkanError.is(error, "duplicateKey")) throw error;
      if (await this.purchaseModel.isOwnedBy(userId, sale)) return true;
      throw new Err("purchase.error.otherAccount");
    }
  }
}
```

The row and the coins land together.

If the coins fail, the row is taken back too, and the app sends the receipt again.

A second try is a yes.

The phone may lose the first answer. The unique index refuses the second row, and the buyer still hears that all is well.

A sale without an account is accepted once.

A code redeemed in the App Store has `accountId: null`. It goes to whoever sends it first.

A refunded or expired sale gives nothing.

It answers `false` and does not throw, so the app can close the sale and is not asked again at every launch.

**apps/myapp/lib/purchase/purchase.signal.ts**

```ts
import { Self, User } from "@libs/shared/srvkit";
import { endpoint, internal, None, slice } from "akanjs/signal";

import * as srv from "../srv";

export class PurchaseInternal extends internal(srv.purchase, () => ({})) {}

export class PurchaseSlice extends slice(srv.purchase, { guards: { root: None, get: None, cru: None } }, () => ({})) {}

export class PurchaseEndpoint extends endpoint(srv.purchase, ({ mutation }) => ({
  redeemPurchase: mutation(Boolean, { guards: [User], mcp: false })
    .body("platform", String)
    .body("receipt", String)
    .with(Self)
    .exec(async function (platform, receipt, self) {
      return await this.purchaseService.redeem(self.id, platform, receipt);
    }),
})) {}
```

### Sell It In The App

Add the plugin with `native: { plugins: ["iap"] }` in `akan.config.ts`. The receipt goes to your server through a store action:

**apps/myapp/lib/purchase/purchase.store.ts**

```ts
import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class PurchaseStore extends store(sig.purchase, () => ({
  // state
})) {
  // action
  async redeemPurchase(platform: string, receipt: string) {
    await fetch.redeemPurchase(platform, receipt);
  }
}
```

**apps/myapp/lib/purchase/Purchase.Util.tsx**

```ts
"use client";
import { st } from "@apps/myapp/client";
import { buttonRecipe } from "akanjs/ui";
import { usePurchase } from "akanjs/webkit/usePurchase";

interface BuyCoinsProps {
  className?: string;
  userId: string;
}
export const BuyCoins = ({ className, userId }: BuyCoinsProps) => {
  const { products, purchaseProduct } = usePurchase({
    platform: "ios",
    productInfo: [
      { id: "coins_100", type: "consumable" },
      { id: "coins_500", type: "consumable" },
    ],
    accountId: userId,
    verify: async ({ platform, receipt }) => {
      await st.do.redeemPurchase(platform, receipt);
      return true;
    },
  });
  return products.map((product) => (
    <button
      key={product.id}
      type="button"
      className={buttonRecipe({ variant: "primary" }, className)}
      onClick={() => void purchaseProduct(product)}
    >
      {product.title} · {product.displayPrice}
    </button>
  ));
};
```

Show it to a signed-in person.

The hook sends unfinished purchases as soon as it is on the page, and the endpoint has to know whose they are.

Let a failure through.

When the action throws, `verify` never answers, the purchase stays unfinished, and the store hands it over again at the next launch.

Give nothing out in the app.

The server did it in the same step. Use `onPay` to read the new balance.

A renewal waits for the app.

Each renewal is a sale with its own `key`, sent when the app is next open. Unlock until `expiresAt`, with a day or two to spare.

Related pages

Every option of the hook and what it answers.

Webhook

The same care for a payment made on the web.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

