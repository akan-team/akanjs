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

The example sells coins and a monthly plan on iOS and Android. It assumes a `wallet` module whose service has `addCoins(userId, count)`, which adds them with `inc` in one write.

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

`StorePurchaseApi` from `@libs/util/srvkit` checks the receipt and answers the sale. One that does not check out throws `util.error.receiptInvalid`:

Field

- key: One id per sale, also after a restore. Keep it once, and no pack is given out twice. Subscriptions: see below.

- originalKey: One id for a whole App Store subscription, of whose sales one counts: see below. For the rest it equals `key`.

- replacesKey: On Google Play, the `key` of the subscription this one took over, or `null`. End what that one opened.

- nextProductId: On Google Play, the plan that takes over at `expiresAt`, or `null`. Open nothing of it before.

- productId, quantity: What was sold, and how many of it are paid for.

- accountId: The `accountId` the app gave `usePurchase`, or `null` when the store knows none.

- state: `"purchased"`, `"expired"` for a subscription nobody pays for now, `"revoked"` once the money went back.

- purchasedAt, expiresAt: From when it holds, and when a subscription ends. `expiresAt` is `null` for the rest.

- environment: `"production"`, or `"sandbox"` when nobody paid.

Apple is not asked.

The receipt carries Apple's signature and its certificates, and the check runs on your server. There is no key to keep.

Google Play is asked every time.

`account` is the JSON key file of a service account. Invite its address under Users and permissions in the Play Console, with "View financial data, orders, and cancellation survey responses" and "Manage orders and subscriptions".

A store that does not answer is not a no.

`util.error.storeUnreachable` leaves the purchase unfinished, and the app sends it again when it next opens. The log says why, such as a service account without the permission.

Sell one product at a time.

A Google Play purchase of several is refused with `util.error.receiptHoldsSeveral`. Google pays it back after three days, and a plan it took over ends with it. The error's text tells the buyer about the refund, so show it.

Testers get real goods for nothing.

Whoever has your TestFlight build, or is a licence tester you named on Google Play, buys free of charge on your real server. Their sale has `environment: "sandbox"`, so leave it out of your revenue. The module below gives each account ten packs that way in 30 days. Do not refuse them all, because Apple's reviewers buy the same way.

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
  originalKey: field(String, { maxlength: 800 }), // shared by all sales of one subscription
  productId: field(String),
  quantity: field(Int),
  environment: field(String), // "sandbox" when nobody paid
  state: field(String), // what the store said last, or "ended" once it needs no more asking
  purchasedAt: field(Date),
  expiresAt: field(Date).optional(), // only a subscription ends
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
import type { StoreSale } from "@libs/util/srvkit";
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
    schema.index({ store: 1, originalKey: 1 });
    schema.index({ user: 1, purchasedAt: -1 });
    schema.index({ isTold: 1, createdAt: 1 });
    schema.index({ store: 1, expiresAt: 1 });
  }
  async writeSale({ store, key, productId, state, expiresAt }: StoreSale) {
    await this.Purchase.updateOne(
      { store, key, state: q.ne("revoked") },
      { productId, state, ...(expiresAt && { expiresAt }) },
    );
    return await this.Purchase.findOne({ store, key });
  }
  async endSale(store: string, key: string) {
    await this.Purchase.updateOne({ store, key }, { state: "ended" });
  }
  async buyerOf({ store, originalKey, replacesKey }: StoreSale) {
    const earlier = q.oneOf([originalKey, replacesKey ?? originalKey]);
    return (await this.Purchase.findOne({ store, originalKey: earlier }))?.user ?? null;
  }
  async listPlans(userId: string) {
    const begun = { user: userId, purchasedAt: q.lte(new Date()), ...q.exists("expiresAt") };
    return await this.Purchase.find(begun).sort({ purchasedAt: -1 }).limit(100);
  }
  async countTests(userId: string) {
    const createdAt = q.gte(dayjs().subtract(30, "day").toDate());
    return await this.Purchase.count({ user: userId, environment: "sandbox", createdAt, ...q.missing("expiresAt") });
  }
  async listEnded() {
    const [expiresAt, updatedAt] = [q.lte(new Date()), q.lte(dayjs().subtract(1, "day").toDate())];
    const ended = { store: "google", state: q.ne("ended"), expiresAt, updatedAt };
    return await this.Purchase.find(ended).sort({ updatedAt: 1 }).limit(100);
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
import { AkanError, dayjs } from "akanjs/base";
import { serve } from "akanjs/service";

import * as db from "../db";
import { Err } from "../dict";
import type * as srv from "../srv";

const coinsOf: { [productId: string]: number | undefined } = { coins_100: 100, coins_500: 500 };
const plans = ["pro_monthly"];
const testsPerMonth = 10;
const spareDays = 2;

export class PurchaseService extends serve(db.purchase, ({ service, plug }) => ({
  walletService: service<srv.WalletService>(),
  storePurchaseApi: plug(StorePurchaseApi),
})) {
  async redeem(userId: string, platform: string, receipt: string) {
    const sale = await this.storePurchaseApi.verify({ platform, receipt });
    const { store, key, originalKey, replacesKey, productId, quantity, environment, state, purchasedAt, expiresAt } =
      sale;
    const owner = sale.accountId ?? (await this.purchaseModel.buyerOf(sale));
    if (owner && owner !== userId) throw new Err("purchase.error.otherAccount");
    if (state !== "purchased") {
      await this.purchaseModel.writeSale(sale);
      return false;
    }
    const coins = coinsOf[productId] ?? 0;
    if (!coins && !plans.includes(productId)) throw new Err("purchase.error.unknownProduct");
    let purchase: db.Purchase;
    try {
      purchase = await this.transaction(async () => {
        const ids = { user: userId, store, key, originalKey, productId };
        const period = { purchasedAt, expiresAt: expiresAt ?? undefined };
        const row = await this.createPurchase({ ...ids, ...period, quantity, environment, state });
        if (replacesKey) await this.purchaseModel.endSale(store, replacesKey);
        if (coins) await this.walletService.addCoins(userId, coins * quantity);
        // Counted last: the wallet is locked by now, so purchases made at the same time count each other.
        if (coins && environment === "sandbox" && (await this.purchaseModel.countTests(userId)) > testsPerMonth)
          throw new Err("purchase.error.tooManyTests");
        return row;
      });
    } catch (error) {
      const known = AkanError.is(error, "duplicateKey") ? await this.purchaseModel.writeSale(sale) : null;
      if (!known) throw error;
      if (known.user !== userId) throw new Err("purchase.error.otherAccount");
      purchase = known;
    }
    if (!purchase.isTold) await this.tellStore(purchase);
    return true;
  }
  async planOf(userId: string) {
    const sales = await this.purchaseModel.listPlans(userId);
    const counting = sales.filter(
      ({ originalKey }, idx) => sales.findIndex((sale) => sale.originalKey === originalKey) === idx,
    );
    const openUntil = dayjs().subtract(spareDays, "day");
    const plan = counting.find(({ state, expiresAt }) => state === "purchased" && expiresAt?.isAfter(openUntil));
    return plan?.productId ?? null;
  }
  async askStores() {
    await Promise.all(
      (await this.purchaseModel.listEnded()).map(async ({ store, key }) => {
        try {
          await this.purchaseModel.writeSale(await this.storePurchaseApi.verify({ platform: store, receipt: key }));
        } catch (error) {
          if (Err.is(error, "util.error.storeUnreachable")) return;
          if (!Err.is(error, "util.error.receiptInvalid")) throw error;
          await this.purchaseModel.endSale(store, key);
        }
      }),
    );
  }
  async tellStores() {
    await Promise.all((await this.purchaseModel.listUntold()).map(async (purchase) => await this.tellStore(purchase)));
  }
  private async tellStore({ id, store, key, productId, expiresAt }: db.Purchase) {
    const sale = { store, key, productId, expiresAt: expiresAt ?? null };
    const isTold = await this.storePurchaseApi.finish(sale, { consume: !!coinsOf[productId] });
    if (isTold) await this.purchaseModel.markTold(id);
  }
}
```

The row and the coins land together.

If the coins fail, the row is taken back too, and the app sends the receipt again.

A second try is a yes.

The phone may lose the first answer. The unique index refuses the second row, `writeSale` writes what the store says now into the first, and the buyer hears that all is well.

Google Play is told last.

`finish` says that it was given out, and `consume` lets a pack be bought again: leave it out for what the buyer keeps. `tellStores` tries every ten minutes while a sale is untold, and so does the phone. After three days Google has paid it back and the goods stay, so watch the log for `Google Play was not told`.

An account sends ten receipts a minute.

Google Play checks 3,000 a minute for your whole app, and the limit shares them out. One past it stays unfinished and is sent again when the app next opens.

Moving from another server?

An old purchase still checks out. Write the keys you already gave coins for into the table first, with `isTold: true`, or an old receipt gives them again.

A sale without an account is accepted once.

A code redeemed in the App Store has `accountId: null` and goes to whoever sends it first. A later sale of the same subscription, or one that replaces it, stays with that account: `buyerOf` finds it.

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
  askStores: cron("*/10 * * * *", { serverMode: "batch" }).exec(async function () {
    await this.purchaseService.askStores();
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

interface ShopProps {
  className?: string;
  userId: string;
}
export const Shop = ({ className, userId }: ShopProps) => {
  const { products, purchaseProduct } = usePurchase({
    platform: "all",
    productInfo: [
      { id: "coins_100", type: "consumable" },
      { id: "coins_500", type: "consumable" },
      { id: "pro_monthly", type: "subscription" },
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

`planOf` in the module above answers the plan a member may use now. It reads the rows, so whatever the store says has to be written there each time: `redeem` and `askStores` do.

A new `key` is not a new payment.

On Google Play the `key` stays when a month is renewed. Somebody who cancels and signs up again within a paid month gets a new one at no charge. So a plan opens something until `expiresAt`, and never gives coins.

The latest one that has begun counts.

Of all sales with one `originalKey`, take the latest `purchasedAt` that has come: an App Store plan that waits for the renewal may be sent a day early. On Google Play one sale names both plans, `productId` until `expiresAt` and then `nextProductId`. A sale with `replacesKey` ends the older one.

A renewal does not come by itself.

On iOS it is a sale of its own, sent when the app next opens. Until then `spareDays` keeps the plan open: set at least your Billing Grace Period. Google Play has to be asked. From `expiresAt` on `askStores` does so daily, until `verify` throws `receiptInvalid`, as a paused plan can come back after months.

`usePurchase` cannot change a plan on Google Play.

Buying another one there starts a second subscription beside the first, and both are charged. Sell a plan only to somebody `planOf` answers `null` for. For the rest open the store's own page with `iap.manageSubscriptions({})` from `akanjs/client/native/iap`, to cancel the first plan there.

Related pages

Every option of the hook and what it answers.

Webhook

The same care for a payment made on the web.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

