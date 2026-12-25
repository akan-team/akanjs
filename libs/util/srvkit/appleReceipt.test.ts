import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { StandInAppStore } from "./appleReceipt.fixture";
import { AppleReceipt } from "./appleReceipt.helper";

const appleRoot = AppleReceipt.rootFingerprint;
const store = new StandInAppStore();
beforeAll(() => {
  AppleReceipt.rootFingerprint = store.rootFingerprint;
});
afterAll(() => {
  AppleReceipt.rootFingerprint = appleRoot;
});

describe("AppleReceipt", () => {
  test("reads a purchase whose certificates lead to the pinned root", async () => {
    expect(await AppleReceipt.read(await store.sign({ productId: "pro_monthly" }))).toMatchObject({
      transactionId: "2000000001",
      productId: "pro_monthly",
    });
  });

  test("refuses a chain that ends at another root, also one that names the pinned root beside its own", async () => {
    const other = new StandInAppStore();
    await expect(AppleReceipt.read(await other.sign())).rejects.toThrow("another root");
    const borrowed = await other.sign({}, { chain: [other.leaf, other.authority, store.root] });
    await expect(AppleReceipt.read(borrowed)).rejects.toThrow("did not issue one another");
    const chain = [other.leaf, store.authority, store.root];
    await expect(AppleReceipt.read(await other.sign({}, { chain }))).rejects.toThrow("did not issue one another");
  });

  test("refuses a changed purchase and a certificate that did not sign it", async () => {
    const [head, , signature] = (await store.sign()).split(".");
    const changed = Buffer.from(JSON.stringify({ productId: "coins_9999", signedDate: Date.now() })).toString(
      "base64url",
    );
    await expect(AppleReceipt.read([head, changed, signature].join("."))).rejects.toThrow();
    const swapped = await store.sign({}, { leaf: store.issue({}), chain: [store.leaf, store.authority, store.root] });
    await expect(AppleReceipt.read(swapped)).rejects.toThrow();
  });

  test("refuses a certificate of the same root that is not one for receipts", async () => {
    const developer = store.issue({ name: "A Developer", extension: undefined });
    await expect(AppleReceipt.read(await store.sign({}, { leaf: developer }))).rejects.toThrow("not one for receipts");
    //? The extension's bytes inside a name do not make it one.
    const named = store.issue({
      name: Buffer.from(StandInAppStore.receiptKey, "hex").toString("latin1"),
      extension: undefined,
    });
    await expect(AppleReceipt.read(await store.sign({}, { leaf: named }))).rejects.toThrow("not one for receipts");
    const notAnAuthority = StandInAppStore.certificate({
      name: "Leaf",
      issuer: store.leaf,
      extension: StandInAppStore.receiptKey,
    });
    const chain = [notAnAuthority, store.leaf, store.root];
    await expect(AppleReceipt.read(await store.sign({}, { leaf: notAnAuthority, chain }))).rejects.toThrow();
  });

  test("holds a certificate against the day the purchase was signed", async () => {
    const leaf = store.issue({ from: new Date("2025-01-01"), until: new Date("2025-12-31") });
    const signedDate = Date.parse("2025-06-01");
    expect(await AppleReceipt.read(await store.sign({ signedDate }, { leaf }))).toMatchObject({ signedDate });
    await expect(AppleReceipt.read(await store.sign({}, { leaf }))).rejects.toThrow("not valid on the day");
    await expect(AppleReceipt.read(await store.sign({ signedDate: undefined }))).rejects.toThrow(
      "not valid on the day",
    );
  });

  test("refuses what is no purchase at all", async () => {
    for (const text of ["", "a.b.c", "not a receipt", `${btoa('{"alg":"none"}')}.e30.`])
      await expect(AppleReceipt.read(text)).rejects.toThrow();
    const short = await store.sign({}, { chain: [store.leaf, store.authority] });
    await expect(AppleReceipt.read(short)).rejects.toThrow("three certificates");
  });
});
