import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { StandInGooglePlay } from "./googlePlay.fixture";
import { PreviewMode } from "./previewMode";
import { StorePurchaseApi } from "./storePurchaseApi";

const accountId = "65a1b2c3d4e5f60718293a4b";
let play: StandInGooglePlay;
let api: StorePurchaseApi;
let lines: string[] = [];
const spies: { mockRestore: () => void }[] = [];
const apiOf = (account = play.account) => {
  const made = Object.assign(new StorePurchaseApi(), { google: { packageName: play.packageName, account } });
  for (const level of ["info", "warn", "error"] as const)
    spies.push(
      spyOn(made.logger, level).mockImplementation((line: unknown) => {
        lines.push(`${level}: ${String(line)}`);
      }),
    );
  return made;
};
const verify = async (receipt: string) => await api.verify({ platform: "google", receipt });
const down = () => Response.json({ error: { status: "UNAVAILABLE" } }, { status: 503 });

beforeEach(() => {
  play = new StandInGooglePlay();
  lines = [];
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation(
      (async (url: string, init?: RequestInit) => await play.fetch(new Request(url, init))) as typeof fetch,
    ),
  );
  api = apiOf();
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe("a Google Play purchase", () => {
  test("answers in the same shape as the App Store's, asked with one sign-in of the service account", async () => {
    const productLineItem = [{ productId: "coins_100", productOfferDetails: { quantity: 3 } }];
    play.sell("token-1", { obfuscatedExternalAccountId: accountId, productLineItem });
    const sale = await verify("token-1");
    expect(sale).toMatchObject({ store: "google", key: "token-1", productId: "coins_100", quantity: 3, accountId });
    expect(sale).toMatchObject({ state: "purchased", expiresAt: null, environment: "production" });
    expect(sale.purchasedAt.toISOString()).toBe("2026-09-21T14:13:20.000Z");
    play.sell("token-2", { testPurchaseContext: { fopType: "TEST" } });
    expect(await verify("token-2")).toMatchObject({ accountId: null, quantity: 1, environment: "sandbox" });
    expect(play.asked.filter((line) => line === "sign in")).toHaveLength(1);
  });

  test("answers a subscription with the day it ends, and only gives what is open now", async () => {
    const externalAccountIdentifiers = { obfuscatedExternalAccountId: accountId };
    play.subscribe("token", { externalAccountIdentifiers, testPurchase: {} }, "2099-01-01T00:00:00Z");
    const sale = await verify("token");
    expect(sale).toMatchObject({
      key: "token",
      originalKey: "token",
      productId: "monthly",
      accountId,
      state: "purchased",
      quantity: 1,
    });
    expect(sale.expiresAt?.toISOString()).toBe("2099-01-01T00:00:00.000Z");
    expect(sale.environment).toBe("sandbox");
    expect(sale.replacesKey).toBeNull();
    play.subscribe("dearer", { linkedPurchaseToken: "token" });
    expect(await verify("dearer")).toMatchObject({ key: "dearer", replacesKey: "token" });
    const past = "2026-10-01T00:00:00Z";
    for (const [subscriptionState, expiryTime, state] of [
      ["IN_GRACE_PERIOD", undefined, "purchased"],
      ["CANCELED", undefined, "purchased"],
      ["CANCELED", past, "expired"],
      ["EXPIRED", past, "expired"],
      ["ON_HOLD", past, "expired"],
      ["PAUSED", undefined, "expired"],
    ] as const) {
      play.subscribe("other", { subscriptionState: `SUBSCRIPTION_STATE_${subscriptionState}` }, expiryTime);
      expect([subscriptionState, (await verify("other")).state]).toEqual([subscriptionState, state]);
    }
  });

  test("tells a refunded purchase, and refuses one nobody has paid for yet", async () => {
    play.sell("refunded", { purchaseStateContext: { purchaseState: "CANCELLED" } });
    expect((await verify("refunded")).state).toBe("revoked");
    for (const [refundableQuantity, state] of [
      [0, "revoked"],
      [1, "purchased"],
      [2, "purchased"],
    ] as const) {
      const productOfferDetails = { quantity: 2, refundableQuantity };
      play.sell("two", { productLineItem: [{ productId: "coins_100", productOfferDetails }] });
      expect(await verify("two")).toMatchObject({ state, quantity: refundableQuantity || 2 });
    }
    play.sell("pending", {
      purchaseStateContext: { purchaseState: "PENDING" },
      purchaseCompletionTime: undefined,
    });
    play.subscribe("signup", { subscriptionState: "SUBSCRIPTION_STATE_PENDING", startTime: undefined });
    for (const token of ["pending", "signup"]) await expect(verify(token)).rejects.toThrow("util.error.receiptInvalid");
    expect(new Set(lines)).toEqual(new Set(["warn: A Google Play purchase was refused: nobody has paid for it"]));
  });

  test("refuses a token Google does not know, and one that would name another address", async () => {
    await expect(verify("made-up")).rejects.toThrow("util.error.receiptInvalid");
    expect(lines[0]).toContain("404 purchaseTokenNotFound");
    expect(lines[0]).not.toContain("made-up");
    play.sell("a/../b?c:consume");
    expect((await verify("a/../b?c:consume")).key).toBe("a/../b?c:consume");
    play.asked.length = 0;
    for (const receipt of ["", ".", ".."]) await expect(verify(receipt)).rejects.toThrow("receiptInvalid");
    expect(play.asked).toEqual([]);
  });

  test("a store that is down or refuses the server is no verdict about the purchase", async () => {
    play.sell("token");
    play.answerInstead = down;
    await expect(verify("token")).rejects.toThrow("util.error.storeUnreachable");
    play.answerInstead = () => Response.json({ error: { errors: [{ reason: "permissionDenied" }] } }, { status: 403 });
    await expect(verify("token")).rejects.toThrow("util.error.storeUnreachable");
    play.answerInstead = () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    };
    await expect(verify("token")).rejects.toThrow("util.error.storeUnreachable");
    expect(lines.map((line) => line.replace(/^error: A Google Play purchase could not be checked: /, ""))).toEqual([
      "Google answered 503 UNAVAILABLE",
      "Google answered 403 permissionDenied",
      "Google did not answer (The operation timed out.)",
    ]);
    play.answerInstead = () => undefined;
    expect((await verify("token")).state).toBe("purchased");
  });

  test("signs in again when Google ended the access token, and says when it takes no key of ours", async () => {
    play.sell("token");
    await verify("token");
    play.forget();
    expect((await verify("token")).state).toBe("purchased");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const strange = { ...play.account, private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
    api = apiOf(strange);
    await expect(verify("token")).rejects.toThrow("util.error.storeUnreachable");
    api = apiOf({ ...play.account, private_key: "not a key" });
    await expect(verify("token")).rejects.toThrow("util.error.storeUnreachable");
    expect(lines[0]).toEndWith("Google refused the service account: 400 invalid_grant");
    expect(lines[1]).toEndWith("the service account's private key cannot be read");
    api = apiOf({ ...play.account, private_key: play.account.private_key.replaceAll("\n", "\\n") });
    expect((await verify("token")).state).toBe("purchased");
    await expect(new StorePurchaseApi().verify({ platform: "google", receipt: "token" })).rejects.toThrow(
      "adaptorNotConfigured",
    );
  });
});

describe("a Google Play purchase that lists several items", () => {
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const [ahead, later, past] = [at(20), at(50), at(-1)];
  const waits = { productId: "yearly", expiryTime: ahead, deferredItemReplacement: { productId: "monthly" } };
  const waiting = { linkedPurchaseToken: "old", lineItems: [waits, { productId: "monthly" }] };
  const renewed = {
    linkedPurchaseToken: "old",
    lineItems: [
      { productId: "yearly", expiryTime: past },
      { productId: "monthly", expiryTime: later },
    ],
  };
  const isAcknowledged = (token: string) =>
    play.purchases.get(token)?.body.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";

  test("opens the present plan until the renewal, names the next one, and is acknowledged", async () => {
    play.subscribe("new", waiting);
    const sale = await verify("new");
    expect(sale).toMatchObject({ key: "new", replacesKey: "old", productId: "yearly", nextProductId: "monthly" });
    expect([sale.state, sale.expiresAt?.toISOString()]).toEqual(["purchased", ahead]);
    expect(await api.finish(sale)).toBe(true);
    expect(isAcknowledged("new")).toBe(true);
    play.subscribe("new", renewed);
    const next = await verify("new");
    expect(next).toMatchObject({ key: "new", productId: "monthly", nextProductId: null, state: "purchased" });
    expect(next.expiresAt?.toISOString()).toBe(later);
  });

  test("is acknowledged as well without a start, and when it is told only after the renewal", async () => {
    play.subscribe("new", { ...waiting, startTime: undefined });
    const sale = await verify("new");
    expect(sale).toMatchObject({ productId: "yearly", state: "purchased" });
    expect(Math.abs(sale.purchasedAt.valueOf() - Date.now())).toBeLessThan(10_000);
    play.subscribe("new", renewed);
    expect(await api.finish(sale)).toBe(true);
    expect(isAcknowledged("new")).toBe(true);
    expect(lines).toEqual([]);
  });

  test("names no next plan once the change was taken back, the subscription cancelled or its renewal failed", async () => {
    const back = { ...waits, deferredItemReplacement: { productId: "yearly" } };
    play.subscribe("back", { linkedPurchaseToken: "new", lineItems: [back, { productId: "yearly" }] });
    play.subscribe("cancelled", { ...waiting, subscriptionState: "SUBSCRIPTION_STATE_CANCELED" });
    for (const token of ["back", "cancelled"])
      expect(await verify(token)).toMatchObject({ productId: "yearly", nextProductId: null, state: "purchased" });
    const lineItems = [{ productId: "monthly" }, { ...waits, expiryTime: past }];
    play.subscribe("held", { lineItems, subscriptionState: "SUBSCRIPTION_STATE_ON_HOLD" });
    expect(await verify("held")).toMatchObject({ productId: "yearly", nextProductId: null, state: "expired" });
  });

  test("reads a prepaid plan, and the top-up that took it over", async () => {
    play.subscribe("topped-up", {
      linkedPurchaseToken: "prepaid",
      lineItems: [{ productId: "weekly", expiryTime: ahead, prepaidPlan: { allowExtendAfterTime: past } }],
    });
    const sale = await verify("topped-up");
    expect(sale).toMatchObject({
      replacesKey: "prepaid",
      productId: "weekly",
      nextProductId: null,
      state: "purchased",
    });
    expect(await api.finish(sale)).toBe(true);
    expect(isAcknowledged("topped-up")).toBe(true);
  });

  test("names the account of a subscription that was taken up again in the Play Store", async () => {
    const outOfAppPurchaseContext = {
      expiredPurchaseToken: "old",
      expiredExternalAccountIdentifiers: { obfuscatedExternalAccountId: accountId },
    };
    play.subscribe("again", { outOfAppPurchaseContext });
    expect(await verify("again")).toMatchObject({ accountId, replacesKey: null });
  });

  test("refuses by name what holds several products at once, until one of them is left", async () => {
    const addOn = { productId: "extra", expiryTime: later };
    play.subscribe("add-ons", { lineItems: [{ productId: "monthly", expiryTime: ahead }, addOn] });
    play.sell("packs", { productLineItem: [{ productId: "coins_100" }, { productId: "coins_500" }] });
    for (const token of ["add-ons", "packs"])
      await expect(verify(token)).rejects.toThrow("util.error.receiptHoldsSeveral");
    expect(lines).toEqual([
      "warn: A Google Play purchase was refused: it holds monthly, extra at once",
      "warn: A Google Play purchase was refused: it holds coins_100, coins_500 at once",
    ]);
    play.subscribe("add-ons", { lineItems: [{ productId: "monthly", expiryTime: past }, addOn] });
    expect(await verify("add-ons")).toMatchObject({ productId: "extra", state: "purchased" });
  });
});

describe("telling Google Play that a sale was given out", () => {
  const statesOf = (token: string) => {
    const body = play.purchases.get(token)?.body ?? {};
    const items = body.productLineItem as { productOfferDetails: { consumptionState: string } }[] | undefined;
    return [body.acknowledgementState, items?.[0]?.productOfferDetails.consumptionState].map((state) =>
      String(state).replace(/^(ACKNOWLEDGEMENT|CONSUMPTION)_STATE_/, ""),
    );
  };

  test("uses up what can be bought again, and acknowledges the rest", async () => {
    play.sell("coins");
    play.sell("for-good");
    play.subscribe("monthly");
    play.asked.length = 0;
    expect(await api.finish(await verify("coins"), { consume: true })).toBe(true);
    expect(await api.finish(await verify("for-good"))).toBe(true);
    expect(await api.finish(await verify("monthly"), { consume: true })).toBe(true);
    expect(play.asked.filter((line) => line.startsWith("POST"))).toEqual([
      "POST products/coins_100:consume",
      "POST products/coins_100:acknowledge",
      "POST subscriptions/monthly:acknowledge",
    ]);
    expect(statesOf("coins")).toEqual(["ACKNOWLEDGED", "CONSUMED"]);
    expect(statesOf("for-good")).toEqual(["ACKNOWLEDGED", "YET_TO_BE_CONSUMED"]);
    expect(statesOf("monthly")[0]).toBe("ACKNOWLEDGED");
  });

  test("finds a subscription that was handed over without its end", async () => {
    play.subscribe("monthly");
    const sale = await verify("monthly");
    expect(await api.finish({ ...sale, expiresAt: null }, { consume: true })).toBe(true);
    expect(statesOf("monthly")[0]).toBe("ACKNOWLEDGED");
    expect(lines).toEqual([]);
  });

  test("has nothing left to tell of a sale that was paid back meanwhile", async () => {
    play.sell("coins");
    const sale = await verify("coins");
    play.sell("coins", { purchaseStateContext: { purchaseState: "CANCELLED" } });
    play.answerInstead = ({ method }) => (method === "POST" ? Response.json({}, { status: 400 }) : undefined);
    expect(await api.finish(sale, { consume: true })).toBe(true);
    expect(lines).toEqual([]);
    play.sell("coins");
    expect(await api.finish(sale, { consume: true })).toBe(false);
  });

  test("has nothing left to tell of a subscription that is over, and tries on while it runs", async () => {
    play.subscribe("monthly");
    const sale = await verify("monthly");
    play.answerInstead = ({ method }) => (method === "POST" ? Response.json({}, { status: 400 }) : undefined);
    expect(await api.finish(sale)).toBe(false);
    lines = [];
    play.subscribe("monthly", { subscriptionState: "SUBSCRIPTION_STATE_EXPIRED" }, "2026-10-01T00:00:00Z");
    expect(await api.finish(sale)).toBe(true);
    expect(lines).toEqual([]);
  });

  test("is done as well when the phone was quicker", async () => {
    play.sell("coins");
    play.subscribe("monthly");
    for (const token of ["coins", "monthly"]) {
      const sale = await verify(token);
      expect(await api.finish(sale, { consume: true })).toBe(true);
      expect(await api.finish(sale, { consume: true })).toBe(true);
    }
    expect(lines).toEqual([]);
  });

  test("answers false and throws nothing when Google cannot be told, so it can be tried again", async () => {
    play.sell("coins");
    const sale = await verify("coins");
    play.answerInstead = down;
    expect(await api.finish(sale, { consume: true })).toBe(false);
    expect(lines).toEqual(["error: Google Play was not told of a sale of coins_100: Google answered 503 UNAVAILABLE"]);
    expect(statesOf("coins")).toEqual(["PENDING", "YET_TO_BE_CONSUMED"]);
    play.answerInstead = ({ method }) =>
      method === "POST" ? Response.json({ error: { status: "INVALID" } }, { status: 400 }) : undefined;
    expect(await api.finish(sale, { consume: true })).toBe(false);
    play.answerInstead = () => undefined;
    expect(await api.finish(sale, { consume: true })).toBe(true);
    expect(statesOf("coins")).toEqual(["ACKNOWLEDGED", "CONSUMED"]);
  });

  test("tells nobody in a preview, and Apple is told by the phone", async () => {
    play.sell("coins");
    const sale = await verify("coins");
    play.asked.length = 0;
    process.env[PreviewMode.env] = "1";
    expect(await api.finish(sale, { consume: true })).toBe(false);
    delete process.env[PreviewMode.env];
    expect(await api.finish({ ...sale, store: "apple" })).toBe(true);
    await expect(api.finish({ ...sale, store: "other" })).rejects.toThrow("util.error.receiptStoreUnsupported");
    expect(play.asked).toEqual([]);
  });
});
