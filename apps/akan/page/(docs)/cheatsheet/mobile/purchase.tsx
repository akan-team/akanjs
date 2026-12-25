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
        ? "앱 안에서 상품을 팔고, 서버에서 스토어에 확인하고, 구매마다 한 번만 지급하기."
        : "Sell a product in the app, check it with the store on your server, and give each purchase out once.";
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
          en: "One id per sale, also after a restore. Keep it once, and no pack is given out twice. Subscriptions: see below.",
          ko: "판매마다 하나인 id로, 구매를 복원해도 같습니다. 한 번만 저장하면 상품을 두 번 지급하지 않습니다. 구독은 아래를 보세요.",
        }),
      },
      {
        name: "originalKey",
        desc: l.trans({
          en: "One id for a whole App Store subscription, of whose sales one counts: see below. For the rest it equals `key`.",
          ko: "App Store 구독 하나에 하나인 id이고, 그중 하나만 유효합니다. 아래를 보세요. 나머지는 `key`와 같습니다.",
        }),
      },
      {
        name: "replacesKey",
        desc: l.trans({
          en: "On Google Play, the `key` of the subscription this one took over, or `null`. End what that one opened.",
          ko: "Google Play에서 이 구독이 이어받은 구독의 `key`이고, 없으면 `null`입니다. 그 구독으로 열어 준 것은 닫으세요.",
        }),
      },
      {
        name: "nextProductId",
        desc: l.trans({
          en: "On Google Play, the plan that takes over at `expiresAt`, or `null`. Open nothing of it before.",
          ko: "Google Play에서 `expiresAt`에 바뀔 요금제이고, 없으면 `null`입니다. 그 전에는 열어 주지 마세요.",
        }),
      },
      {
        name: "productId, quantity",
        desc: l.trans({
          en: "What was sold, and how many of it are paid for.",
          ko: "팔린 상품과, 그중 환불되지 않은 개수입니다.",
        }),
      },
      {
        name: "accountId",
        desc: l.trans({
          en: "The `accountId` the app gave `usePurchase`, or `null` when the store knows none.",
          ko: "앱이 `usePurchase`에 준 `accountId`입니다. 스토어가 모르면 `null`입니다.",
        }),
      },
      {
        name: "state",
        desc: l.trans({
          en: '`"purchased"`, `"expired"` for a subscription nobody pays for now, `"revoked"` once the money went back.',
          ko: '`"purchased"`, 지금 결제되어 있지 않은 구독은 `"expired"`, 돈이 되돌아간 구매는 `"revoked"`입니다.',
        }),
      },
      {
        name: "purchasedAt, expiresAt",
        desc: l.trans({
          en: "From when it holds, and when a subscription ends. `expiresAt` is `null` for the rest.",
          ko: "효력이 시작되는 시각과 구독이 끝나는 시각입니다. 구독이 아니면 `expiresAt`은 `null`입니다.",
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
        lead: l.trans({ en: "Apple is not asked.", ko: "Apple에는 묻지 않습니다." }),
        body: l.trans({
          en: "The receipt carries Apple's signature and its certificates, and the check runs on your server. There is no key to keep.",
          ko: "영수증에 Apple의 서명과 인증서가 들어 있어서 서버 안에서 확인이 끝납니다. 보관할 키도 없습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Google Play is asked every time.", ko: "Google Play에는 매번 묻습니다." }),
        body: l.trans({
          en: '`account` is the JSON key file of a service account. Invite its address under Users and permissions in the Play Console, with "View financial data, orders, and cancellation survey responses" and "Manage orders and subscriptions".',
          ko: '`account`는 서비스 계정의 JSON 키 파일입니다. Play Console의 사용자 및 권한에서 그 주소를 초대하고 "View financial data, orders, and cancellation survey responses"와 "Manage orders and subscriptions" 권한을 주세요.',
        }),
      },
      {
        lead: l.trans({
          en: "A store that does not answer is not a no.",
          ko: "스토어가 응답하지 않는 것은 거절이 아닙니다.",
        }),
        body: l.trans({
          en: "`util.error.storeUnreachable` leaves the purchase unfinished, and the app sends it again when it next opens. The log says why, such as a service account without the permission.",
          ko: "`util.error.storeUnreachable`이면 구매는 끝나지 않은 채로 남고, 앱이 다음에 열릴 때 다시 보냅니다. 권한 없는 서비스 계정 같은 원인은 로그에 남습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Sell one product at a time.", ko: "한 번에 한 상품만 파세요." }),
        body: l.trans({
          en: "A Google Play purchase of several is refused with `util.error.receiptHoldsSeveral`. Google pays it back after three days, and a plan it took over ends with it. The error's text tells the buyer about the refund, so show it.",
          ko: "Google Play에서 여러 상품을 한 번에 산 구매는 `util.error.receiptHoldsSeveral`로 거절합니다. 사흘 뒤 Google이 환불하고, 그 구매가 이어받은 요금제도 함께 끝납니다. 에러 문구가 환불된다고 알려 주니 구매자에게 그대로 보여 주세요.",
        }),
      },
      {
        lead: l.trans({
          en: "Testers get real goods for nothing.",
          ko: "테스터는 돈을 내지 않고 실제 상품을 받습니다.",
        }),
        body: l.trans({
          en: 'Whoever has your TestFlight build, or is a licence tester you named on Google Play, buys free of charge on your real server. Their sale has `environment: "sandbox"`, so leave it out of your revenue. The module below gives each account ten packs that way in 30 days. Do not refuse them all, because Apple\'s reviewers buy the same way.',
          ko: 'TestFlight 빌드를 받은 사람과 Google Play에 지정한 라이선스 테스터는 실제 서버에서 돈을 내지 않고 삽니다. 이런 판매는 `environment`가 `"sandbox"`이니 매출에서 빼세요. 아래 모듈은 이런 코인을 계정마다 30일에 열 번까지 지급합니다. Apple 심사자도 이렇게 사므로 모두 거절하면 안 됩니다.',
        }),
      },
      {
        lead: l.trans({ en: "A later refund is not told yet.", ko: "나중에 환불되어도 아직 알 수 없습니다." }),
        body: l.trans({
          en: "The app does not pass it on, and an App Store receipt says what held when Apple signed it, so what was given stays. Look for refunds in App Store Connect and the Play Console, or take the stores' notifications yourself.",
          ko: "앱은 환불을 전하지 않고 App Store 영수증은 Apple이 서명한 때의 내용이므로, 지급한 것은 그대로 남습니다. App Store Connect와 Play Console에서 환불을 확인하거나 스토어의 알림을 직접 받으세요.",
        }),
      },
      {
        lead: l.trans({ en: "Xcode's own store is refused.", ko: "Xcode의 가짜 스토어는 거절합니다." }),
        body: l.trans({
          en: "A StoreKit configuration file signs with a key of your Mac. Test with a sandbox account instead.",
          ko: "StoreKit configuration 파일은 내 Mac의 키로 서명합니다. 대신 샌드박스 계정으로 테스트하세요.",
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
          en: "The phone may lose the first answer. The unique index refuses the second row, `writeSale` writes what the store says now into the first, and the buyer hears that all is well.",
          ko: "휴대폰이 첫 응답을 못 받을 수 있습니다. 유니크 인덱스가 두 번째 행을 막고, `writeSale`이 스토어가 지금 답한 내용을 첫 행에 쓰고, 구매자에게는 성공으로 답합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Google Play is told last.", ko: "Google Play에는 마지막에 알립니다." }),
        body: l.trans({
          en: "`finish` says that it was given out, and `consume` lets a pack be bought again: leave it out for what the buyer keeps. `tellStores` tries every ten minutes while a sale is untold, and so does the phone. After three days Google has paid it back and the goods stay, so watch the log for `Google Play was not told`.",
          ko: "`finish`는 지급했다고 알리고, `consume`은 코인을 다시 살 수 있게 합니다. 한 번 사서 계속 쓰는 상품에는 빼세요. 알리지 못한 판매는 `tellStores`가 10분마다 다시 알리고, 휴대폰도 함께 알립니다. 사흘이 지나면 Google은 환불하고 지급한 것은 남으니, 로그에서 `Google Play was not told`를 살피세요.",
        }),
      },
      {
        lead: l.trans({
          en: "An account sends ten receipts a minute.",
          ko: "계정마다 1분에 영수증 열 개까지 받습니다.",
        }),
        body: l.trans({
          en: "Google Play checks 3,000 a minute for your whole app, and the limit shares them out. One past it stays unfinished and is sent again when the app next opens.",
          ko: "Google Play가 앱 전체에 1분에 3,000개까지 확인해 주므로 계정마다 나누어 씁니다. 넘친 구매는 끝나지 않은 채로 남아, 앱을 다시 열 때 다시 옵니다.",
        }),
      },
      {
        lead: l.trans({ en: "Moving from another server?", ko: "다른 서버에서 옮겨 오나요?" }),
        body: l.trans({
          en: "An old purchase still checks out. Write the keys you already gave coins for into the table first, with `isTold: true`, or an old receipt gives them again.",
          ko: "예전 구매도 여전히 확인됩니다. 이미 지급한 `key`를 먼저 `isTold: true`로 테이블에 넣어 두세요. 그러지 않으면 옛 영수증으로 코인을 또 받습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A sale without an account is accepted once.",
          ko: "계정이 없는 구매는 한 번만 받습니다.",
        }),
        body: l.trans({
          en: "A code redeemed in the App Store has `accountId: null` and goes to whoever sends it first. A later sale of the same subscription, or one that replaces it, stays with that account: `ownerOf` finds it.",
          ko: "App Store에서 직접 쓴 코드는 `accountId`가 `null`이고, 먼저 보낸 사람이 받습니다. 같은 구독의 다음 판매나 그 구독을 이어받은 판매는 `ownerOf`가 찾은 그 계정의 것입니다.",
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
        lead: l.trans({ en: "A new `key` is not a new payment.", ko: "새 `key`가 새 결제는 아닙니다." }),
        body: l.trans({
          en: "On Google Play the `key` stays when a month is renewed. Somebody who cancels and signs up again within a paid month gets a new one at no charge. So a plan opens something until `expiresAt`, and never gives coins.",
          ko: "Google Play에서는 구독이 갱신되어도 `key`가 그대로입니다. 결제한 기간 안에 해지했다가 다시 구독하면 돈을 내지 않고 새 `key`를 받습니다. 그러니 구독으로는 `expiresAt`까지 열어 주기만 하고 코인은 지급하지 마세요.",
        }),
      },
      {
        lead: l.trans({
          en: "The latest one that has begun counts.",
          ko: "이미 시작된 것 중 가장 늦은 판매만 유효합니다.",
        }),
        body: l.trans({
          en: "Of all sales with one `originalKey`, take the latest `purchasedAt` that has come: an App Store plan that waits for the renewal may be sent a day early. On Google Play one sale names both plans, `productId` until `expiresAt` and then `nextProductId`. A sale with `replacesKey` ends the older one.",
          ko: "`originalKey`가 같은 판매 중에서 이미 지난 `purchasedAt`이 가장 늦은 것을 쓰세요. 갱신일에 바뀌는 App Store 요금제는 하루 먼저 올 수 있습니다. Google Play에서는 판매 하나에 두 요금제가 있습니다. `expiresAt`까지는 `productId`, 그 뒤는 `nextProductId`입니다. `replacesKey`가 있으면 이전 판매는 끝납니다.",
        }),
      },
      {
        lead: l.trans({ en: "A renewal does not come by itself.", ko: "구독 갱신은 저절로 오지 않습니다." }),
        body: l.trans({
          en: "On iOS it is a sale of its own, sent when the app next opens. Until then `spareDays` keeps the plan open: set at least your Billing Grace Period. Google Play has to be asked. From `expiresAt` on `askStores` does so daily, until `verify` throws `receiptInvalid`, as a paused plan can come back after months.",
          ko: "iOS에서는 별개의 판매이고, 앱을 다시 열 때 옵니다. 그때까지 `spareDays` 동안 열어 두니, App Store Connect에서 정한 결제 유예 기간 이상으로 두세요. Google Play에는 물어야 합니다. `expiresAt`부터 `askStores`가 날마다 묻고, `verify`가 `receiptInvalid`를 던지면 멈춥니다. 일시중지한 구독은 몇 달 뒤에도 돌아옵니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`usePurchase` cannot change a plan on Google Play.",
          ko: "Google Play에서는 `usePurchase`로 요금제를 바꿀 수 없습니다.",
        }),
        body: l.trans({
          en: "Buying another one there starts a second subscription beside the first, and both are charged. Sell a plan only to somebody `planOf` answers `null` for. For the rest open the store's own page with `iap.manageSubscriptions({})` from `akanjs/client/native/iap`, to cancel the first plan there.",
          ko: "다른 요금제를 사면 이전 구독 옆에 하나가 더 생겨 둘 다 결제됩니다. `planOf`가 `null`인 사람에게만 파세요. 나머지는 `akanjs/client/native/iap`의 `iap.manageSubscriptions({})`로 스토어의 구독 화면을 열어, 거기서 먼저 해지하게 하세요.",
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
                  en: "`usePurchase` sells in the app, and your server decides whether a purchase counts: `StorePurchaseApi.verify` answers what the store says of it, and a unique index gives it out once.",
                  ko: "`usePurchase`가 앱에서 팔고, 구매를 인정할지는 서버가 정합니다. `StorePurchaseApi.verify`가 스토어가 확인한 내용을 알려 주고, 유니크 인덱스가 한 번만 지급하게 합니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The example sells coins and a monthly plan on iOS and Android. It assumes a `wallet` module whose service has `addCoins(userId, count)`, which adds them with `inc` in one write.",
                  ko: "예제는 iOS와 Android에서 코인과 월간 요금제를 팝니다. service에 `addCoins(userId, count)`가 있고, `inc`로 한 번에 더하는 `wallet` 모듈이 있다고 가정합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="check" title={l.trans({ en: "What The Store Says", ko: "스토어가 확인해 주는 내용" })}>
          <Docs.Title>{l.trans({ en: "What The Store Says", ko: "스토어가 확인해 주는 내용" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Name your app as each store knows it in `env.server.*`, and leave out a store you do not sell in. A purchase made in another app is refused:",
                  ko: "각 스토어에 등록된 앱 이름을 `env.server.*`에 적고, 팔지 않는 스토어는 뺍니다. 다른 앱에서 산 구매는 거절합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/env/env.server.debug.ts"
            code={`export const env = {
  // ...the other settings
  storePurchase: {
    apple: { bundleId: "com.myapp.app" },
    google: {
      packageName: "com.myapp.app",
      account: { client_email: "store@myapp.iam.gserviceaccount.com", private_key: "<from the JSON key file>" },
    },
  },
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

export class PurchaseInsight extends via(Purchase, (field) => ({})) {}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.document.ts"
            code={`import type { StoreSale } from "@libs/util/srvkit";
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
  async ownerOf({ store, originalKey, replacesKey }: StoreSale) {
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
    const owner = sale.accountId ?? (await this.purchaseModel.ownerOf(sale));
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
      const known = AkanError.is(error, "duplicateKey") ? await this.purchaseModel.writeSale(sale) : null; // [!code highlight]
      if (!known) throw error;
      if (known.user !== userId) throw new Err("purchase.error.otherAccount");
      purchase = known;
    }
    if (!purchase.isTold) await this.tellStore(purchase); // [!code highlight]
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
}`}
          />
          <Docs.Description>{notes(serviceNotes)}</Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/purchase/purchase.signal.ts"
            code={`import { Self, User } from "@libs/shared/srvkit";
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
                  en: "`planOf` in the module above answers the plan a member may use now. It reads the rows, so whatever the store says has to be written there each time: `redeem` and `askStores` do.",
                  ko: "위 모듈의 `planOf`는 회원이 지금 쓸 수 있는 요금제를 답합니다. 저장된 행을 읽으므로, 스토어가 답할 때마다 그 내용을 행에 써야 합니다. `redeem`과 `askStores`가 그렇게 합니다.",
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
