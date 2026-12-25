import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { StoreAccountId } from "akanjs/common";
import { StandInAppStore } from "./appleReceipt.fixture";
import { AppleReceipt } from "./appleReceipt.helper";
import { StorePurchaseApi } from "./storePurchaseApi";

const appleRoot = AppleReceipt.rootFingerprint;
const appStore = new StandInAppStore();
const api = Object.assign(new StorePurchaseApi(), { apple: { bundleId: "com.example.app" } });
const verify = async (purchase: object) =>
  await api.verify({ platform: "apple", receipt: await appStore.sign(purchase) });

beforeAll(() => {
  AppleReceipt.rootFingerprint = appStore.rootFingerprint;
});
afterAll(() => {
  AppleReceipt.rootFingerprint = appleRoot;
});

describe("StorePurchaseApi", () => {
  test("answers what the App Store signed, with the account the purchase was started for", async () => {
    const accountId = "65a1b2c3d4e5f60718293a4b";
    const sale = await verify({ appAccountToken: StoreAccountId.toUuid(accountId).toUpperCase(), quantity: 3 });
    expect(sale).toMatchObject({ store: "apple", key: "2000000001", productId: "coins_100", quantity: 3, accountId });
    expect(sale).toMatchObject({ state: "purchased", expiresAt: null, environment: "production" });
    expect(sale.purchasedAt.valueOf()).toBe(1790000000000);
    expect((await verify({})).accountId).toBeNull();
  });

  test("a restored product has the key it was sold under, and another purchase of it has its own", async () => {
    const restored = await verify({ transactionId: "2000000007" });
    expect(restored).toMatchObject({ key: "2000000001", originalKey: "2000000001" });
    const second = await verify({ transactionId: "2000000008", originalTransactionId: "2000000008" });
    expect(second).toMatchObject({ key: "2000000008", originalKey: "2000000008" });
    expect(await verify({ originalTransactionId: undefined })).toMatchObject({ key: "2000000001" });
  });

  test("a restored month of a subscription has the key it was sold under, and a renewal has its own", async () => {
    const expiresDate = Date.now() + 60_000;
    for (const [month, next] of [
      [{ webOrderLineItemId: "7000" }, { webOrderLineItemId: "7001" }],
      [{ expiresDate }, { expiresDate: expiresDate + 60_000 }],
    ]) {
      const sold = await verify({ expiresDate, ...month });
      const restored = await verify({ expiresDate, ...month, transactionId: "2000000007" });
      const renewal = await verify({ expiresDate, ...next, transactionId: "2000000008" });
      expect(restored.key).toBe(sold.key);
      expect(renewal.key).not.toBe(sold.key);
      expect([sold, restored, renewal].map(({ originalKey }) => originalKey)).toEqual(Array(3).fill("2000000001"));
    }
  });

  test("a plan that waits for the renewal changes nothing, and comes as a sale of its own", async () => {
    const plan = { transactionId: "2000000001", webOrderLineItemId: "7000", expiresDate: Date.now() + 60_000 };
    const waiting = { productId: "pro", autoRenewProductId: "basic", autoRenewStatus: 1 };
    const open = await verify({ ...plan, ...waiting });
    expect(open).toMatchObject({ productId: "pro", state: "purchased" });
    expect(open.expiresAt?.valueOf()).toBe(plan.expiresDate);
    await expect(verify({ ...waiting, transactionId: undefined, bundleId: undefined })).rejects.toThrow(
      "receiptInvalid",
    );
    const next = { transactionId: "2000000009", webOrderLineItemId: "7001", expiresDate: plan.expiresDate + 60_000 };
    const renewal = await verify({ ...next, productId: "basic", purchaseDate: plan.expiresDate });
    expect(renewal.purchasedAt.valueOf()).toBe(plan.expiresDate);
    expect(renewal).toMatchObject({ productId: "basic", originalKey: open.originalKey });
    expect(renewal.key).not.toBe(open.key);
  });

  test("tells a refund, a subscription that ran out and a purchase nobody paid for", async () => {
    const expiresDate = Date.now() + 60_000;
    expect(await verify({ expiresDate })).toMatchObject({ state: "purchased" });
    expect((await verify({ expiresDate })).expiresAt?.valueOf()).toBe(expiresDate);
    expect(await verify({ expiresDate: Date.now() - 60_000 })).toMatchObject({ state: "expired" });
    expect(await verify({ expiresDate, revocationDate: Date.now() })).toMatchObject({ state: "revoked" });
    expect(await verify({ expiresDate, isUpgraded: true })).toMatchObject({ state: "revoked" });
    expect(await verify({ environment: "Sandbox" })).toMatchObject({ state: "purchased", environment: "sandbox" });
  });

  test("refuses another app's purchase, a download, and what Apple did not sign", async () => {
    await expect(verify({ bundleId: "com.example.other" })).rejects.toThrow("util.error.receiptInvalid");
    const download = { transactionId: undefined, productId: undefined, receiptType: "Production" };
    await expect(verify(download)).rejects.toThrow("util.error.receiptInvalid");
    for (const receipt of ["", "not a receipt", await new StandInAppStore().sign()])
      await expect(api.verify({ platform: "apple", receipt })).rejects.toThrow("util.error.receiptInvalid");
  });

  test("says what it cannot check: a store it does not know, and an app without settings", async () => {
    await expect(api.verify({ platform: "google", receipt: "token" })).rejects.toThrow("receiptStoreUnsupported");
    const receipt = await appStore.sign();
    await expect(new StorePurchaseApi().verify({ platform: "apple", receipt })).rejects.toThrow("adaptorNotConfigured");
  });
});
