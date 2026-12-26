import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AppleReceipt } from "./appleReceipt.helper";
import { StandInNotifications } from "./storeNotification.fixture";
import { StoreNotificationApi } from "./storeNotificationApi";
import { StorePurchaseApi } from "./storePurchaseApi";

const appleRoot = AppleReceipt.rootFingerprint;
let calls: StandInNotifications;
let api: StoreNotificationApi;
let lines: string[] = [];
const spies: { mockRestore: () => void }[] = [];
const refused = "util.error.notificationInvalid";

beforeEach(() => {
  calls = new StandInNotifications();
  lines = [];
  AppleReceipt.rootFingerprint = calls.appStore.rootFingerprint;
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation(
      (async (url: string, init?: RequestInit) => await calls.fetch(new Request(url, init))) as typeof fetch,
    ),
  );
  const { packageName, account } = calls.play;
  const options = { apple: { bundleId: "com.example.app" }, google: { packageName, account, push: calls.push } };
  const storePurchaseApi = Object.assign(new StorePurchaseApi(), options);
  api = Object.assign(new StoreNotificationApi(), { ...options, storePurchaseApi });
  for (const { logger } of [api, storePurchaseApi])
    for (const level of ["info", "warn", "error"] as const)
      spies.push(
        spyOn(logger, level).mockImplementation((line: unknown) => {
          lines.push(`${level}: ${String(line)}`);
        }),
      );
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  AppleReceipt.rootFingerprint = appleRoot;
});

describe("a notification of the App Store", () => {
  test("answers the sale as a receipt of it does, with what happened", async () => {
    const signedDate = Date.now() - 5_000;
    const transaction = { signedDate, revocationDate: signedDate - 1_000, quantity: 3 };
    const notice = await api.read(await calls.apple("REFUND", { transaction }));
    const receipt = await calls.appStore.sign(transaction);
    expect(notice).toEqual({
      event: "revoked",
      sale: await api.storePurchaseApi.verify({ platform: "apple", receipt }),
    });
    expect(notice?.sale).toMatchObject({ key: "2000000001", state: "revoked", quantity: 3, environment: "production" });
    expect(notice?.sale.saidAt.valueOf()).toBe(signedDate);
  });

  test("names what happened to a sale", async () => {
    const expiresDate = Date.now() + 60_000;
    for (const [type, subtype, event] of [
      ["ONE_TIME_CHARGE", undefined, "purchased"],
      ["SUBSCRIBED", "INITIAL_BUY", "purchased"],
      ["DID_RENEW", undefined, "renewed"],
      ["DID_RENEW", "BILLING_RECOVERY", "renewed"],
      ["DID_CHANGE_RENEWAL_STATUS", "AUTO_RENEW_DISABLED", "cancelled"],
      ["DID_CHANGE_RENEWAL_STATUS", "AUTO_RENEW_ENABLED", "resumed"],
      ["DID_CHANGE_RENEWAL_STATUS", "BUNDLE_PLAN_CHANGE", "other"],
      ["EXPIRED", "VOLUNTARY", "expired"],
      ["GRACE_PERIOD_EXPIRED", undefined, "expired"],
      ["REVOKE", undefined, "revoked"],
      ["REFUND_REVERSED", undefined, "reinstated"],
      ["REFUND_DECLINED", undefined, "other"],
      ["PRICE_INCREASE", "PENDING", "other"],
      ["SOMETHING_NEW", undefined, "other"],
    ] as const) {
      const notice = await api.read(await calls.apple(type, { transaction: { expiresDate }, payload: { subtype } }));
      expect([type, subtype, notice?.event]).toEqual([type, subtype, event]);
      expect(notice?.sale.state).toBe("purchased");
    }
  });

  test("keeps a plan open through the grace period Apple gives a failed payment", async () => {
    const transaction = { expiresDate: Date.now() - 60_000, webOrderLineItemId: "7000" };
    const read = async (renewal?: object) =>
      (await api.read(await calls.apple("DID_FAIL_TO_RENEW", { transaction, renewal })))?.sale;
    const gracePeriodExpiresDate = Date.now() + 86_400_000;
    const open = await read({ gracePeriodExpiresDate });
    expect(open).toMatchObject({ state: "purchased", key: "2000000001:7000" });
    expect(open?.expiresAt?.valueOf()).toBe(gracePeriodExpiresDate);
    for (const renewal of [
      undefined,
      {},
      { gracePeriodExpiresDate: Date.now() - 1_000 },
      { gracePeriodExpiresDate, originalTransactionId: "2000000099" },
    ])
      expect((await read(renewal))?.state).toBe("expired");
    const refund = { ...transaction, revocationDate: Date.now() };
    const notice = await api.read(
      await calls.apple("REFUND", { transaction: refund, renewal: { gracePeriodExpiresDate } }),
    );
    expect(notice?.sale.state).toBe("revoked");
  });

  test("says yes to one that names no sale", async () => {
    expect(await api.read(await calls.apple("TEST", { transaction: null }))).toBeNull();
    const summary = { data: undefined, summary: { requestIdentifier: "1" } };
    expect(await api.read(await calls.apple("RENEWAL_EXTENSION", { payload: summary }))).toBeNull();
    expect(lines).toEqual([
      "info: The App Store sent a notification without a sale: TEST",
      "info: The App Store sent a notification without a sale: RENEWAL_EXTENSION",
    ]);
  });

  test("refuses what Apple did not sign, a buyer's own receipt, and the news of another app", async () => {
    const strange = new StandInNotifications();
    await expect(api.read(await strange.apple("REFUND"))).rejects.toThrow(refused);
    const [head, body, signature] = (await calls.applePayload("REFUND")).split(".");
    const said = JSON.parse(Buffer.from(body, "base64url").toString()) as object;
    const changed = Buffer.from(JSON.stringify({ ...said, notificationType: "REFUND_REVERSED" })).toString("base64url");
    for (const signedPayload of [
      [head, changed, signature].join("."),
      await calls.appStore.sign(),
      await calls.applePayload("REFUND", { data: { bundleId: "com.example.other" } }),
      await calls.applePayload("REFUND", {
        transaction: { environment: "Sandbox" },
        data: { environment: "Production" },
      }),
      await calls.applePayload("TEST", { transaction: null, data: { bundleId: "com.example.other" } }),
      "not signed",
      "",
    ])
      await expect(api.read(calls.request({ signedPayload }))).rejects.toThrow(refused);
    const foreign = await strange.appStore.sign();
    const mixed = await calls.apple("REFUND", { data: { signedTransactionInfo: foreign } });
    await expect(api.read(mixed)).rejects.toThrow("util.error.receiptInvalid");
  });

  test("marks a sale nobody paid for", async () => {
    const notice = await api.read(await calls.apple("REFUND", { transaction: { environment: "Sandbox" } }));
    expect(notice?.sale.environment).toBe("sandbox");
  });
});

describe("a call of neither store", () => {
  test("is refused unread past its limit, and when it is no JSON", async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const endless = new Request("https://example.com", { method: "POST", body });
    await expect(api.read(endless)).rejects.toThrow(refused);
    expect(sent).toBeLessThan(6);
    for (const text of [
      "",
      "null",
      "[]",
      '"text"',
      "7",
      "{",
      '{"signedPayload":{"a":1}}',
      '{"message":{"data":"e30="}}',
    ])
      await expect(api.read(calls.request(text))).rejects.toThrow(refused);
    await expect(api.read(new Request("https://example.com", { method: "POST" }))).rejects.toThrow(refused);
  });

  test("says which setting is missing", async () => {
    const bare = new StoreNotificationApi();
    await expect(bare.read(await calls.apple("REFUND"))).rejects.toThrow("adaptorNotConfigured");
    await expect(bare.read(await calls.google({ testNotification: {} }))).rejects.toThrow("adaptorNotConfigured");
  });
});

describe("a notification of Google Play", () => {
  const subscription = (notificationType: number, purchaseToken = "monthly") => ({
    subscriptionNotification: { version: "1.0", notificationType, purchaseToken },
  });
  const product = (notificationType: number, purchaseToken = "coins") => ({
    oneTimeProductNotification: { version: "1.0", notificationType, purchaseToken, sku: "coins_100" },
  });
  const voided = (purchaseToken: string, productType: number, refundType: number) => ({
    voidedPurchaseNotification: { purchaseToken, orderId: "GPA.1", productType, refundType },
  });
  const read = async (notification: object) => await api.read(await calls.google(notification));

  test("asks Google Play what holds, whatever the notification says", async () => {
    calls.play.subscribe("monthly", {}, "2099-01-01T00:00:00Z");
    const before = Date.now();
    const notice = await read(subscription(13));
    expect(notice).toMatchObject({ event: "expired", sale: { store: "google", key: "monthly", state: "purchased" } });
    expect(notice?.sale.expiresAt?.toISOString()).toBe("2099-01-01T00:00:00.000Z");
    expect(notice?.sale.saidAt.valueOf()).toBeGreaterThanOrEqual(before);
    for (const [type, event] of [
      [1, "renewed"],
      [2, "renewed"],
      [3, "cancelled"],
      [4, "purchased"],
      [5, "expired"],
      [6, "other"],
      [7, "resumed"],
      [10, "expired"],
      [12, "revoked"],
      [99, "other"],
    ] as const)
      expect([type, (await read(subscription(type)))?.event]).toEqual([type, event]);
    expect(calls.keysAsked).toBe(1);
  });

  test("tells a refund in full, one of a part, and one that Google Play has not taken in yet", async () => {
    calls.play.sell("coins", { purchaseStateContext: { purchaseState: "CANCELLED" } });
    expect(await read(product(2))).toMatchObject({ event: "revoked", sale: { state: "revoked" } });
    expect(await read(voided("coins", 2, 1))).toMatchObject({ event: "revoked", sale: { state: "revoked" } });
    calls.play.sell("coins", {
      productLineItem: [{ productId: "coins_100", productOfferDetails: { quantity: 3, refundableQuantity: 2 } }],
    });
    expect(await read(voided("coins", 2, 2))).toMatchObject({ sale: { state: "purchased", quantity: 2 } });
    calls.play.sell("coins");
    expect(await read(product(1))).toMatchObject({ event: "purchased", sale: { state: "purchased" } });
    expect(await read(voided("coins", 2, 1))).toMatchObject({ event: "revoked", sale: { state: "revoked" } });
    calls.play.subscribe("monthly");
    expect(await read(voided("monthly", 1, 1))).toMatchObject({ event: "revoked", sale: { state: "purchased" } });
  });

  test("says yes to one there is nothing to do about", async () => {
    calls.play.sell("pending", {
      purchaseStateContext: { purchaseState: "PENDING" },
      purchaseCompletionTime: undefined,
    });
    calls.play.sell("packs", { productLineItem: [{ productId: "coins_100" }, { productId: "coins_500" }] });
    for (const token of ["pending", "packs", "unknown"]) expect(await read(product(1, token))).toBeNull();
    calls.play.asked.length = 0;
    for (const notification of [
      { testNotification: { version: "1.0" } },
      { pendingRefundReviewNotification: { pendingRefundToken: "a", orderId: "b" } },
      { ...subscription(12), packageName: "com.example.other" },
      { subscriptionNotification: { notificationType: 12, purchaseToken: { a: 1 } } },
    ])
      expect(await read(notification)).toBeNull();
    expect(calls.play.asked).toEqual([]);
    expect(lines).toContain("info: Google Play sent a notification: a test");
  });

  test("refuses a token that is not the one of the push subscription, and asks Google Play nothing", async () => {
    calls.play.sell("coins");
    const refund = voided("coins", 2, 1);
    for (const options of [
      { claims: { email: "stranger@example.iam.gserviceaccount.com" } },
      { claims: { email_verified: false } },
      { claims: { email_verified: "true" } },
      { claims: { email: undefined } },
    ])
      await expect(api.read(await calls.google(refund, options))).rejects.toThrow(refused);
    expect(calls.keysAsked).toBe(0);
    const past = Math.floor(Date.now() / 1000) - 60;
    for (const options of [
      { isForged: true },
      { kid: "unknown" },
      { claims: { aud: "https://example.com/another" } },
      { claims: { iss: "https://example.com" } },
      { claims: { exp: past } },
      { claims: { exp: undefined } },
    ])
      await expect(api.read(await calls.google(refund, options))).rejects.toThrow(refused);
    expect(calls.keysAsked).toBe(1);
    const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(
      JSON.stringify({ email: calls.push.serviceAccount, email_verified: true, aud: calls.push.audience }),
    ).toString("base64url")}.`;
    for (const token of ["x", "a.b.c", unsigned])
      await expect(api.read(calls.request({}, { authorization: `Bearer ${token}` }))).rejects.toThrow(refused);
    expect(calls.play.asked).toEqual([]);
  });

  test("is no verdict while Google cannot be asked, so that it is sent again", async () => {
    calls.play.sell("coins");
    calls.areKeysAway = true;
    await expect(read(voided("coins", 2, 1))).rejects.toThrow("util.error.storeUnreachable");
    calls.areKeysAway = false;
    calls.play.answerInstead = () => Response.json({ error: { status: "UNAVAILABLE" } }, { status: 503 });
    await expect(read(voided("coins", 2, 1))).rejects.toThrow("util.error.storeUnreachable");
    calls.play.answerInstead = () => undefined;
    expect((await read(voided("coins", 2, 1)))?.sale.state).toBe("revoked");
  });
});
