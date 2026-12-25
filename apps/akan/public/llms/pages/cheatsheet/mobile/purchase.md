# In-App Purchase

- Source: /cheatsheet/mobile/purchase
- Mirror: /llms/pages/cheatsheet/mobile/purchase.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- In-App Purchase (#overview)
- What The Store Says (#check)
- Give It Out Once (#once)
- Sell It In The App (#app)
- Subscriptions (#subscription)

## Content

### In-App Purchase

`usePurchase` sells in the app, and your server decides whether a purchase counts: `StorePurchaseApi.verify` answers what the store says of it, and a unique index gives it out once.

The example sells coins on iOS and Android. It assumes a `wallet` module whose service has `addCoins(userId, count)`, which adds them with `inc` in one write.

### What The Store Says

Name your app as each store knows it in `env.server.*`, and leave out a store you do not sell in. A purchase made in another app is refused:

**apps/myapp/env/env.server.debug.ts**

```ts
export const env = {
  // ...the other settings
  storePurchase: {
    apple: { bundleId: "com.myapp.app" },
    google: {
      packageName: "com.myapp.app",
      account: { client_email: "store@myapp.iam.gserviceaccount.com", private_key: "<from the JSON key file>" },
    },
  },
};
```

`StorePurchaseApi` from `@libs/util/srvkit` checks the receipt and answers the sale. One that does not check out throws `util.error.receiptInvalid`, and one of several products at once `util.error.receiptHoldsSeveral`:

Field

- key: One id per sale, also after a restore. Keep it once, and no pack is given out twice. Subscriptions: see below.

- originalKey: One id for a whole App Store subscription, whose newest sale counts. For the rest it equals `key`.

- replacesKey: On Google Play, the `key` of the subscription this one took over, or `null`. End what that one opened.

- productId, quantity: What was sold, and how many of it are paid for.

- accountId: The `accountId` the app gave `usePurchase`, or `null` when it gave none.

- state: `"purchased"`, `"expired"` for a subscription nobody pays for now, `"revoked"` once the money went back.

- purchasedAt, expiresAt: When it was bought, and when a subscription ends. `expiresAt` is `null` for the rest.

- environment: `"production"`, or `"sandbox"` when nobody paid.

Apple is not asked.

The receipt carries Apple's signature and its certificates, and the check runs on your server. There is no key to keep.

Google Play is asked every time.

`account` is the JSON key file of a service account. Invite its address under Users and permissions in the Play Console, with "View financial data, orders, and cancellation survey responses" and "Manage orders and subscriptions".

A store that does not answer is not a no.

`util.error.storeUnreachable` leaves the purchase unfinished, and the app sends it again when it next opens. The log says why, such as a service account without the permission.

Testers get real goods for nothing.

Whoever has your TestFlight build, or is a licence tester you named on Google Play, buys free of charge on your real server. Their sale has `environment: "sandbox"`, so leave it out of your revenue. The module below gives each account ten of them in 30 days. Do not refuse them all, because Apple's reviewers buy the same way.

A later refund is not told yet.

The app does not pass it on, and an App Store receipt says what held when Apple signed it, so what was given stays. Look for refunds in App Store Connect and the Play Console, or take the stores' notifications yourself.

Xcode's own store is refused.

A StoreKit configuration file signs with a key of your Mac. Test with a sandbox account instead.

### Give It Out Once

Make a module for the sales with `akan create-module purchase myapp`. Nobody opens these rows, so `Purchase.Util.tsx` is the only screen file to keep:

**apps/myapp/lib/purchase/purchase.constant.ts**

```ts
import { ID, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class PurchaseInput extends via((field) => ({
  user: field(ID, { ref: "user" }),
  store: field(String, { maxlength: 20 }),
  key: field(String, { maxlength: 800 }), // the store's own id of the sale
  productId: field(String),
  quantity: field(Int),
  environment: field(String), // "sandbox" when nobody paid
})) {}

export class PurchaseObject extends via(PurchaseInput, (field) => ({
  isTold: field(Boolean, { default: false }), // Google Play knows that it was given out
})) {}

export class LightPurchase extends via(PurchaseObject, ["productId", "quantity"] as const, (resolve) => ({})) {}

export class Purchase extends via(PurchaseObject, LightPurchase, (resolve) => ({})) {}

export class PurchaseInsight extends via(Purchase, (field) => ({})) {}
```

**apps/myapp/lib/purchase/purchase.document.ts**

```ts
import { dayjs } from "akanjs/base";
import { by, documentQueryHelper as q, from, into, type SchemaOf } from "akanjs/document";

import * as cnst from "../cnst";

export class PurchaseFilter extends from(cnst.Purchase, (filter) => ({
  query: {},
  sort: {},
})) {}

export class Purchase extends by(cnst.Purchase) {}

export class PurchaseModel extends into(Purchase, PurchaseFilter, cnst.purchase, () => ({})) {
  static override _onSchema(schema: SchemaOf<PurchaseModel, Purchase>) {
    schema.index({ store: 1, key: 1 }, { unique: true });
    schema.index({ user: 1, environment: 1 });
    schema.index({ isTold: 1, createdAt: 1 });
  }
  async findSale({ store, key }: { store: string; key: string }) {
    return await this.Purchase.findOne({ store, key });
  }
  async countTests(userId: string) {
    const createdAt = q.gte(dayjs().subtract(30, "day").toDate());
    return await this.Purchase.count({ user: userId, environment: "sandbox", createdAt });
  }
  async listUntold() {
    const createdAt = q.gte(dayjs().subtract(3, "day").toDate());
    return await this.Purchase.find({ isTold: false, createdAt }).sort({ createdAt: 1 }).limit(100);
  }
  async markTold(id: string) {
    await this.Purchase.updateOne({ id }, { isTold: true });
  }
}
```

The service writes the row and gives the coins in one transaction. `otherAccount`, `unknownProduct` and `tooManyTests` go in the `.error({})` of the module's dictionary:

**apps/myapp/lib/purchase/purchase.service.ts**

```ts
import { StorePurchaseApi } from "@libs/util/srvkit";
import { AkanError } from "akanjs/base";
import { serve } from "akanjs/service";

import * as db from "../db";
import { Err } from "../dict";
import type * as srv from "../srv";

const coinsOf: { [productId: string]: number | undefined } = { coins_100: 100, coins_500: 500 };
const testsPerMonth = 10;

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
    let purchase: db.Purchase;
    try {
      purchase = await this.transaction(async () => {
        const row = await this.createPurchase({ user: userId, store, key, productId, quantity, environment });
        await this.walletService.addCoins(userId, coins * quantity);
        // Counted last: the wallet is locked by now, so purchases made at the same time count each other.
        if (environment === "sandbox" && (await this.purchaseModel.countTests(userId)) > testsPerMonth)
          throw new Err("purchase.error.tooManyTests");
        return row;
      });
    } catch (error) {
      const known = AkanError.is(error, "duplicateKey") ? await this.purchaseModel.findSale(sale) : null;
      if (!known) throw error;
      if (known.user !== userId) throw new Err("purchase.error.otherAccount");
      purchase = known;
    }
    if (!purchase.isTold) await this.tellStore(purchase);
    return true;
  }
  async tellStores() {
    await Promise.all((await this.purchaseModel.listUntold()).map(async (purchase) => await this.tellStore(purchase)));
  }
  private async tellStore({ id, store, key, productId }: db.Purchase) {
    const sale = { store, key, productId, expiresAt: null };
    if (await this.storePurchaseApi.finish(sale, { consume: true })) await this.purchaseModel.markTold(id);
  }
}
```

The row and the coins land together.

If the coins fail, the row is taken back too, and the app sends the receipt again.

A second try is a yes.

The phone may lose the first answer. The unique index refuses the second row, and the buyer still hears that all is well.

Google Play is told last.

`finish` says that the coins were given, and `consume` lets the pack be bought again: leave it out for what the buyer keeps. Google pays back what nobody told it about within three days, so `tellStores` tries again every ten minutes while a sale is untold. The phone tells Google too.

An account sends ten receipts a minute.

Google Play checks 3,000 a minute for your whole app, and the limit shares them out. One past it stays unfinished and is sent again when the app next opens.

Moving from another server?

An old purchase still checks out. Write the keys you already gave coins for into the table first, with `isTold: true`, or an old receipt gives them again.

A sale without an account is accepted once.

A code redeemed in the App Store has `accountId: null`. It goes to whoever sends it first.

An expired sale gives nothing.

It answers `false` and does not throw, so the app can close the sale and is not asked again at every launch.

**apps/myapp/lib/purchase/purchase.signal.ts**

```ts
import { Self, User } from "@libs/shared/srvkit";
import { endpoint, internal, None, slice } from "akanjs/signal";

import * as srv from "../srv";

export class PurchaseInternal extends internal(srv.purchase, ({ cron }) => ({
  tellStores: cron("*/10 * * * *", { serverMode: "batch" }).exec(async function () {
    await this.purchaseService.tellStores();
  }),
})) {}

export class PurchaseSlice extends slice(srv.purchase, { guards: { root: None, get: None, cru: None } }, () => ({})) {}

export class PurchaseEndpoint extends endpoint(srv.purchase, ({ mutation }) => ({
  redeemPurchase: mutation(Boolean, { guards: [User], mcp: false, rateLimit: { calls: 10, by: "account" } })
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
    platform: "all",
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

### Subscriptions

The module above gives coins for each sale. A subscription opens something until `expiresAt` instead, so keep `originalKey`, `purchasedAt` and `expiresAt` with its sales.

A new `key` is not a new payment.

On Google Play the `key` stays when a month is renewed. Somebody who cancels and signs up again within a paid month gets a new one at no charge. So a sale opens something until `expiresAt`, and never gives coins.

The newest sale counts.

In the App Store that is the latest `purchasedAt` of one `originalKey`: after an upgrade Apple pays back the rest of the older one. On Google Play the new sale names the older one's `key` as `replacesKey`. End the older one in both.

A plan can start later.

On Google Play a change that waits for the renewal keeps the old `productId` and names the new plan as `nextProductId`: open the old one, and call `verify` again once `expiresAt` has passed. In the App Store the new plan comes as a sale of its own, up to a day early: leave the older one open until its `expiresAt`.

A renewal does not come by itself.

On iOS it is a sale of its own, sent when the app next opens. On Google Play call `verify` with the same `key` once `expiresAt` has passed. While that answers `expired`, ask again for 60 days: a payment that failed can still go through. Leave a day or two to spare.

Related pages

Every option of the hook and what it answers.

Webhook

The same care for a payment made on the web.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

