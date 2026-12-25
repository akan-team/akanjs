import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

interface Note {
  lead: string;
  body: string;
}

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 인앱 구매 | Akan.js" : "Native: In-App Purchase | Akan.js";
    const description =
      lang === "ko"
        ? "앱 안에서 상품을 팔고, 서버에서 Apple의 서명을 확인하고, 구매마다 한 번만 지급하기."
        : "Sell a product in the app, check Apple's signature on your server, and give each purchase out once.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();

    const notes = (items: Note[]) => (
      <ul className="my-4 list-disc space-y-2 pl-5">
        {items.map((item, idx) => (
          <li key={idx}>
            <strong>
              <Docs.CodeText>{item.lead}</Docs.CodeText>
            </strong>{" "}
            <Docs.CodeText>{item.body}</Docs.CodeText>
          </li>
        ))}
      </ul>
    );

    const saleRows = [
      {
        name: "key",
        desc: l.trans({
          en: "One id per paid sale, also after a restore. Keep it once, and nothing is given out twice.",
          ko: "돈을 낸 판매마다 하나인 id로, 구매를 복원해도 같습니다. 한 번만 저장하면 두 번 지급하지 않습니다.",
        }),
      },
      {
        name: "originalKey",
        desc: l.trans({
          en: "One id for a whole subscription, whose newest sale counts. For the rest it equals `key`.",
          ko: "구독 하나에 하나인 id이고, 그중 가장 새 판매만 유효합니다. 구독이 아니면 `key`와 같습니다.",
        }),
      },
      {
        name: "productId, quantity",
        desc: l.trans({ en: "What was sold, and how many.", ko: "팔린 상품과 개수입니다." }),
      },
      {
        name: "accountId",
        desc: l.trans({
          en: "The `accountId` the app gave `usePurchase`, or `null` when it gave none.",
          ko: "앱이 `usePurchase`에 준 `accountId`입니다. 주지 않았으면 `null`입니다.",
        }),
      },
      {
        name: "state",
        desc: l.trans({
          en: '`"purchased"`, `"expired"` for a subscription that ran out, `"revoked"` once the money went back.',
          ko: '`"purchased"`, 기간이 끝난 구독은 `"expired"`, 돈이 되돌아간 구매는 `"revoked"`입니다.',
        }),
      },
      {
        name: "purchasedAt, expiresAt",
        desc: l.trans({
          en: "When it was bought, and when a subscription ends. `expiresAt` is `null` for the rest.",
          ko: "산 시각과 구독이 끝나는 시각입니다. 구독이 아니면 `expiresAt`은 `null`입니다.",
        }),
      },
      {
        name: "environment",
        desc: l.trans({
          en: '`"production"`, or `"sandbox"` when nobody paid.',
          ko: '`"production"`이거나, 돈을 내지 않은 구매면 `"sandbox"`입니다.',
        }),
      },
    ];

    const checkNotes: Note[] = [
      {
        lead: l.trans({ en: "Nothing is asked of Apple.", ko: "Apple에 묻지 않습니다." }),
        body: l.trans({
          en: "The receipt carries Apple's signature and its certificates, and the check runs on your server. There is no key to keep.",
          ko: "영수증에 Apple의 서명과 인증서가 들어 있어서 서버 안에서 확인이 끝납니다. 보관할 키도 없습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Testers get real goods for nothing.",
          ko: "테스터는 돈을 내지 않고 실제 상품을 받습니다.",
        }),
        body: l.trans({
          en: 'Whoever has your TestFlight build buys free of charge on your real server. Their sale has `environment: "sandbox"`, so leave it out of your revenue. The module below gives each account ten of them in 30 days. Do not refuse them all, because Apple\'s reviewers buy the same way.',
          ko: 'TestFlight 빌드를 받은 사람은 실제 서버에서 돈을 내지 않고 삽니다. 이런 판매는 `environment`가 `"sandbox"`이니 매출에서 빼세요. 아래 모듈은 계정마다 30일에 열 번까지 지급합니다. Apple 심사자도 이렇게 사므로 모두 거절하면 안 됩니다.',
        }),
      },
      {
        lead: l.trans({ en: "A later refund is not told yet.", ko: "나중에 환불되어도 아직 알 수 없습니다." }),
        body: l.trans({
          en: "A receipt says what held when Apple signed it, and the app does not pass a refund on, so what was given stays. Look for refunds in App Store Connect, or take Apple's server notifications yourself.",
          ko: "영수증은 Apple이 서명한 때의 내용이고 앱도 환불을 전하지 않으므로, 지급한 것은 그대로 남습니다. App Store Connect에서 환불을 확인하거나 Apple의 서버 알림을 직접 받으세요.",
        }),
      },
      {
        lead: l.trans({ en: "Xcode's own store is refused.", ko: "Xcode의 가짜 스토어는 거절합니다." }),
        body: l.trans({
          en: "A StoreKit configuration file signs with a key of your Mac. Test with a sandbox account instead.",
          ko: "StoreKit configuration 파일은 내 Mac의 키로 서명합니다. 대신 샌드박스 계정으로 테스트하세요.",
        }),
      },
      {
        lead: l.trans({ en: "Google Play is not checked yet.", ko: "Google Play는 아직 확인하지 않습니다." }),
        body: l.trans({
          en: "A receipt from Android is refused with `util.error.receiptStoreUnsupported`. Ask Google's Play Developer API yourself for those.",
          ko: "Android 영수증은 `util.error.receiptStoreUnsupported`로 거절합니다. 직접 Google의 Play Developer API에 물어야 합니다.",
        }),
      },
    ];

    const serviceNotes: Note[] = [
      {
        lead: l.trans({ en: "The row and the coins land together.", ko: "행과 코인은 함께 저장됩니다." }),
        body: l.trans({
          en: "If the coins fail, the row is taken back too, and the app sends the receipt again.",
          ko: "코인 지급이 실패하면 행도 되돌리고, 앱이 영수증을 다시 보냅니다.",
        }),
      },
      {
        lead: l.trans({ en: "A second try is a yes.", ko: "두 번째 요청에도 성공으로 답합니다." }),
        body: l.trans({
          en: "The phone may lose the first answer. The unique index refuses the second row, and the buyer still hears that all is well.",
          ko: "휴대폰이 첫 응답을 못 받을 수 있습니다. 유니크 인덱스가 두 번째 행을 막고, 구매자에게는 성공으로 답합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A sale without an account is accepted once.",
          ko: "계정이 없는 구매는 한 번만 받습니다.",
        }),
        body: l.trans({
          en: "A code redeemed in the App Store has `accountId: null`. It goes to whoever sends it first.",
          ko: "App Store에서 직접 쓴 코드는 `accountId`가 `null`입니다. 먼저 보낸 사람이 받습니다.",
        }),
      },
      {
        lead: l.trans({ en: "An expired sale gives nothing.", ko: "기간이 끝난 구매는 지급하지 않습니다." }),
        body: l.trans({
          en: "It answers `false` and does not throw, so the app can close the sale and is not asked again at every launch.",
          ko: "에러 없이 `false`로 답합니다. 그래야 앱이 거래를 닫고, 실행할 때마다 다시 묻지 않습니다.",
        }),
      },
    ];

    const appNotes: Note[] = [
      {
        lead: l.trans({ en: "Show it to a signed-in person.", ko: "로그인한 사람에게만 보여 줍니다." }),
        body: l.trans({
          en: "The hook sends unfinished purchases as soon as it is on the page, and the endpoint has to know whose they are.",
          ko: "훅은 화면에 올라오자마자 끝나지 않은 구매를 보냅니다. endpoint가 누구의 구매인지 알아야 합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Let a failure through.", ko: "실패는 그대로 둡니다." }),
        body: l.trans({
          en: "When the action throws, `verify` never answers, the purchase stays unfinished, and the store hands it over again at the next launch.",
          ko: "action이 던지면 `verify`가 답하지 않으므로 구매는 끝나지 않은 채로 남고, 다음 실행 때 스토어가 다시 넘겨줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "Give nothing out in the app.", ko: "앱에서는 지급하지 않습니다." }),
        body: l.trans({
          en: "The server did it in the same step. Use `onPay` to read the new balance.",
          ko: "서버가 같은 단계에서 이미 지급했습니다. `onPay`는 새 잔액을 읽는 데 씁니다.",
        }),
      },
    ];

    const subscriptionNotes: Note[] = [
      {
        lead: l.trans({ en: "The newest sale counts.", ko: "가장 새 판매만 유효합니다." }),
        body: l.trans({
          en: "The sales of one subscription share their `originalKey`. After an upgrade Apple pays back the rest of the older one, so end every sale but the one with the latest `purchasedAt`.",
          ko: "한 구독의 판매는 `originalKey`가 같습니다. 더 비싼 구독으로 바꾸면 Apple이 이전 구독의 남은 기간을 환불하니, `purchasedAt`이 가장 늦은 판매만 남기고 나머지는 끝내세요.",
        }),
      },
      {
        lead: l.trans({ en: "A plan can start later.", ko: "나중에 시작되는 요금제도 있습니다." }),
        body: l.trans({
          en: "A plan of a lower level, or of the same level with another length, starts at the renewal and comes as a sale of its own, up to a day early. Leave the older one open until its `expiresAt`.",
          ko: "등급이 낮은 요금제나 등급은 같고 기간이 다른 요금제는 갱신일에 시작되며, 길게는 하루 먼저 별개의 판매로 옵니다. 이전 판매는 그 `expiresAt`까지 열어 두세요.",
        }),
      },
      {
        lead: l.trans({ en: "A renewal waits for the app.", ko: "구독 갱신은 앱을 열어야 옵니다." }),
        body: l.trans({
          en: "Each renewal is a sale with its own `key`, sent when the app is next open. Leave a day or two to spare after `expiresAt`.",
          ko: "갱신마다 `key`가 다른 판매이고, 앱을 다시 열 때 옵니다. `expiresAt`보다 하루이틀 여유를 두고 열어 두세요.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "In-App Purchase", ko: "인앱 구매" })}>
          <Docs.Title>{l.trans({ en: "In-App Purchase", ko: "인앱 구매" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`usePurchase` sells in the app, and your server decides whether a purchase counts: `StorePurchaseApi.verify` answers what the store signed, and a unique index gives it out once.",
                  ko: "`usePurchase`가 앱에서 팔고, 구매를 인정할지는 서버가 정합니다. `StorePurchaseApi.verify`가 스토어가 서명한 내용을 알려 주고, 유니크 인덱스가 한 번만 지급하게 합니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The example sells coins on iOS. It assumes a `wallet` module whose service has `addCoins(userId, count)`, which adds them with `inc` in one write.",
                  ko: "예제는 iOS에서 코인을 팝니다. service에 `addCoins(userId, count)`가 있고, `inc`로 한 번에 더하는 `wallet` 모듈이 있다고 가정합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="check" title={l.trans({ en: "What The Store Signed", ko: "스토어가 서명한 내용" })}>
          <Docs.Title>{l.trans({ en: "What The Store Signed", ko: "스토어가 서명한 내용" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Name the bundle id your app is sold under in `env.server.*`. A receipt of another app is refused:",
                  ko: "앱이 팔리는 bundle id를 `env.server.*`에 적습니다. 다른 앱의 영수증은 거절합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/env/env.server.debug.ts"
            code={`export const env = {
  // ...the other settings
  storePurchase: { apple: { bundleId: "com.myapp.app" } },
};`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`StorePurchaseApi` from `@libs/util/srvkit` checks the receipt and answers the sale. One that does not check out throws `util.error.receiptInvalid`:",
                  ko: "`@libs/util/srvkit`의 `StorePurchaseApi`가 영수증을 확인하고 판매 내용을 돌려줍니다. 맞지 않으면 `util.error.receiptInvalid`를 던집니다:",
                })}
              </Docs.CodeText>
            </div>
            <Docs.IntroTable type={l.trans({ en: "Field", ko: "필드" })} items={saleRows} />
            {notes(checkNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="once" title={l.trans({ en: "Give It Out Once", ko: "한 번만 지급하기" })}>
          <Docs.Title>{l.trans({ en: "Give It Out Once", ko: "한 번만 지급하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Make a module for the sales with `akan create-module purchase myapp`. Nobody opens these rows, so `Purchase.Util.tsx` is the only screen file to keep:",
                  ko: "`akan create-module purchase myapp`으로 판매 모듈을 만듭니다. 이 행을 여는 사람은 없으니 화면 파일은 `Purchase.Util.tsx`만 남깁니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.constant.ts"
            code={`import { ID, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class PurchaseInput extends via((field) => ({
  user: field(ID, { ref: "user" }),
  store: field(String, { maxlength: 20 }),
  key: field(String, { maxlength: 800 }), // the store's own id of the sale
  productId: field(String),
  quantity: field(Int),
  environment: field(String), // "sandbox" when nobody paid
})) {}

export class PurchaseObject extends via(PurchaseInput, (field) => ({})) {}

export class LightPurchase extends via(PurchaseObject, ["productId", "quantity"] as const, (resolve) => ({})) {}

export class Purchase extends via(PurchaseObject, LightPurchase, (resolve) => ({})) {}

export class PurchaseInsight extends via(Purchase, (field) => ({})) {}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.document.ts"
            code={`import { dayjs } from "akanjs/base";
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
  }
  async ownerOf({ store, key }: { store: string; key: string }) {
    return (await this.Purchase.findOne({ store, key }))?.user ?? null;
  }
  async countTests(userId: string) {
    const createdAt = q.gte(dayjs().subtract(30, "day").toDate());
    return await this.Purchase.count({ user: userId, environment: "sandbox", createdAt });
  }
}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The service writes the row and gives the coins in one transaction. `otherAccount`, `unknownProduct` and `tooManyTests` go in the `.error({})` of the module's dictionary:",
                  ko: "service는 한 트랜잭션에서 행을 쓰고 코인을 지급합니다. `otherAccount`, `unknownProduct`, `tooManyTests`는 모듈 dictionary의 `.error({})`에 적습니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.service.ts"
            code={`import { StorePurchaseApi } from "@libs/util/srvkit";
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
    try {
      await this.transaction(async () => {
        await this.createPurchase({ user: userId, store, key, productId, quantity, environment });
        await this.walletService.addCoins(userId, coins * quantity);
        // Counted last: the wallet is locked by now, so purchases made at the same time count each other.
        if (environment === "sandbox" && (await this.purchaseModel.countTests(userId)) > testsPerMonth)
          throw new Err("purchase.error.tooManyTests");
      });
      return true;
    } catch (error) {
      const owner = AkanError.is(error, "duplicateKey") ? await this.purchaseModel.ownerOf(sale) : null;
      if (!owner) throw error;
      if (owner !== userId) throw new Err("purchase.error.otherAccount");
      return true;
    }
  }
}`}
          />
          <Docs.Description>{notes(serviceNotes)}</Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.signal.ts"
            code={`import { Self, User } from "@libs/shared/srvkit";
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
})) {}`}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="app" title={l.trans({ en: "Sell It In The App", ko: "앱에서 팔기" })}>
          <Docs.Title>{l.trans({ en: "Sell It In The App", ko: "앱에서 팔기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'Add the plugin with `native: { plugins: ["iap"] }` in `akan.config.ts`. The receipt goes to your server through a store action:',
                  ko: '`akan.config.ts`에 `native: { plugins: ["iap"] }`로 플러그인을 넣습니다. 영수증은 store action으로 서버에 보냅니다:',
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.store.ts"
            code={`import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class PurchaseStore extends store(sig.purchase, () => ({
  // state
})) {
  // action
  async redeemPurchase(platform: string, receipt: string) {
    await fetch.redeemPurchase(platform, receipt);
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/Purchase.Util.tsx"
            code={`"use client";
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
    accountId: userId, // [!code highlight]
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
};`}
          />
          <Docs.Description>{notes(appNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="subscription" title={l.trans({ en: "Subscriptions", ko: "구독" })}>
          <Docs.Title>{l.trans({ en: "Subscriptions", ko: "구독" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The module above gives coins for each sale. A subscription opens something until `expiresAt` instead, so keep `originalKey`, `purchasedAt` and `expiresAt` with its sales.",
                  ko: "위 모듈은 판매마다 코인을 지급합니다. 구독은 그 대신 `expiresAt`까지 무언가를 열어 주므로, 판매에 `originalKey`, `purchasedAt`, `expiresAt`도 함께 저장하세요.",
                })}
              </Docs.CodeText>
            </div>
            {notes(subscriptionNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/references/akanjs/webkit#usePurchase",
                  title: "usePurchase",
                  desc: l.trans({
                    en: "Every option of the hook and what it answers.",
                    ko: "훅의 모든 옵션과 돌려주는 값입니다.",
                  }),
                },
                {
                  href: "/cheatsheet/interface/webhook",
                  title: l.trans({ en: "Webhook", ko: "Webhook" }),
                  desc: l.trans({
                    en: "The same care for a payment made on the web.",
                    ko: "웹에서 한 결제를 같은 방식으로 받는 법입니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
