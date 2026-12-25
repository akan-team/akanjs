import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { AkanNativeError } from "@akanjs/native/core";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import type { IapProduct, IapPurchaseArgs, IapTransaction } from "@akanjs/native/plugins/iap";

import { until } from "../test/until";
import { fakeReact, hooks } from "./hookHarness.fixture";

const product: IapProduct = {
  id: "coins_100",
  type: "consumable",
  title: "100 coins",
  description: "",
  displayPrice: "₩1,200",
  price: 1200,
  currency: "KRW",
  offers: [],
};
const purchaseOf = (id: string): IapTransaction => ({
  id,
  productId: "coins_100",
  state: "purchased",
  purchaseDate: 1790000000000,
  quantity: 1,
  verification: { jws: `jws-${id}`, transactionId: id },
});

const state = {
  calls: [] as string[],
  sent: [] as IapPurchaseArgs[],
  accounts: [] as (string | undefined)[],
  finished: [] as string[],
  paid: [] as string[],
  unfinished: [] as IapTransaction[],
  verified: 0,
  purchase: null as AkanNativeError | IapTransaction | null,
  finish: null as AkanNativeError | null,
};
let host: MockHost | null = null;
const originalFetch = globalThis.fetch;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeAll(async () => {
  mock.module("react", () =>
    fakeReact({
      useEffect: (fn: () => (() => undefined) | undefined) => {
        const cleanup = fn();
        if (cleanup) hooks.cleanups.push(cleanup);
      },
      lazy: (loader: unknown) => ({ loader }),
    }),
  );
  //? The hook imports its plugins on first use; a first, uncached import can outlast settle() on a loaded machine.
  await Promise.all([import("akanjs/client/native/iap"), import("akanjs/client/native/app")]);
});

const installShell = (platform: "ios" | "android" = "ios") => {
  host = installMockHost({
    platform,
    plugins: {
      app: { methods: { getInfo: () => ({ id: "com.example.app", name: "Example", version: "1.0.0" }) } },
      iap: {
        methods: {
          getProducts: ({ ids }: { ids: string[] }) => {
            state.calls.push(`getProducts ${ids.join(",")}`);
            return { products: [product], invalidIds: [] };
          },
          getUnfinished: () => {
            state.calls.push("getUnfinished");
            return { transactions: state.unfinished };
          },
          changePlan: (args: IapPurchaseArgs) => {
            state.sent.push(args);
            return { status: "purchased", transaction: state.purchase };
          },
          purchase: (args: IapPurchaseArgs) => {
            state.sent.push(args);
            state.calls.push(`purchase ${args.productId}`);
            state.accounts.push(args.accountId);
            if (state.purchase instanceof AkanNativeError) throw state.purchase;
            return { status: "purchased", transaction: state.purchase };
          },
          finish: ({ transactionId }: { transactionId: string }) => {
            if (state.finish) throw state.finish;
            state.finished.push(transactionId);
          },
        },
        events: ["transaction"],
      },
    },
  });
  globalThis.fetch = (async () => {
    state.verified += 1;
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  return host;
};

const hookOf = async (platform: "ios" | "android" | "all" = "all", accountId?: string | null) => {
  const { usePurchase } = await import("./usePurchase");
  hooks.index = 0;
  return usePurchase({
    platform,
    productInfo: [{ id: "coins_100", type: "consumable" }],
    url: "https://b.example.com",
    accountId,
    onPay: ({ id }) => {
      state.paid.push(id);
    },
  });
};

const closeShell = () => {
  for (const cleanup of hooks.cleanups.splice(0)) cleanup();
  hooks.states.length = 0;
  host?.uninstall();
  host = null;
};

afterEach(() => {
  closeShell();
  globalThis.fetch = originalFetch;
  Object.assign(state, { calls: [], sent: [], accounts: [], finished: [], paid: [], unfinished: [], verified: 0 });
  Object.assign(state, { purchase: null, finish: null });
});

describe("usePurchase", () => {
  test("at mount: loads the products and finishes what the last launch left unfinished, and later transactions", async () => {
    const shell = installShell();
    state.unfinished = [purchaseOf("left-over")];
    await hookOf();
    await settle();

    expect(state.calls).toEqual(["getProducts coins_100", "getUnfinished"]);
    expect(state.finished).toEqual(["left-over"]);
    expect(hooks.states[1]).toEqual([product]);

    shell.emit("iap", "transaction", purchaseOf("ask-to-buy"));
    await settle();
    expect(state.finished).toEqual(["left-over", "ask-to-buy"]);
  });

  test("a shell on a platform the app does not sell in asks the store nothing", async () => {
    installShell();
    await hookOf("android");
    await settle();
    expect(state.calls).toEqual([]);
  });

  test("a purchase answers purchased once finished, cancelled when the sheet is closed", async () => {
    installShell();
    const purchase = await hookOf();
    await settle();

    state.purchase = purchaseOf("bought-now");
    expect(await purchase.purchaseProduct(product)).toBe("purchased");
    state.purchase = new AkanNativeError("CANCELLED", "closed");
    expect(await purchase.purchaseProduct("coins_100")).toBe("cancelled");
    expect(state.finished).toEqual(["bought-now"]);
  });

  test("an offer by its token as before, and a plan change with the subscription it replaces", async () => {
    installShell();
    const purchase = await hookOf();
    await settle();

    state.purchase = purchaseOf("with-an-offer");
    expect(await purchase.purchaseProduct(product, "offer-1")).toBe("purchased");
    state.purchase = purchaseOf("new-plan");
    const replaces = { transactionId: "old-plan", mode: "chargeDifference" } as const;
    expect(await purchase.purchaseProduct("pro_yearly", { offerToken: "offer-2", replaces })).toBe("purchased");
    expect(state.sent).toEqual([
      { productId: "coins_100", offerToken: "offer-1" },
      { productId: "pro_yearly", offerToken: "offer-2", replaces },
    ]);
    expect(state.finished).toEqual(["with-an-offer", "new-plan"]);
  });

  test("a purchase the server finished first is purchased all the same, and one left unfinished comes back only to be finished", async () => {
    const shell = installShell("android");
    const purchase = await hookOf();
    await until(() => state.calls.includes("getUnfinished"));

    state.purchase = purchaseOf("consumed-by-the-server");
    state.finish = new AkanNativeError("INVALID_ARGS", "Google Play billing ITEM_NOT_OWNED (8)");
    expect(await purchase.purchaseProduct(product)).toBe("purchased");
    expect(state.finished).toEqual([]);

    state.finish = null;
    shell.emit("iap", "transaction", purchaseOf("consumed-by-the-server"));
    await until(() => state.finished.length > 0);
    expect(state.finished).toEqual(["consumed-by-the-server"]);
    expect(state.paid).toEqual(["consumed-by-the-server"]);
    expect(state.verified).toBe(1);
  });

  test("the purchase carries whose it is: as a UUID to the App Store, as it is to Google Play", async () => {
    for (const platform of ["ios", "android"] as const) {
      installShell(platform);
      state.purchase = purchaseOf(`bought-on-${platform}`);
      await (await hookOf("all", "65a1b2c3d4e5f60718293a4b")).purchaseProduct(product);
      closeShell();
    }
    expect(state.accounts).toEqual(["65a1b2c3-d4e5-8f60-8718-293a4b000000", "65a1b2c3d4e5f60718293a4b"]);
    for (const nobody of [undefined, null, ""]) {
      installShell();
      state.purchase = purchaseOf(`bought-by-${nobody}`);
      await (await hookOf("all", nobody)).purchaseProduct(product);
      closeShell();
    }
    expect(state.accounts.slice(2)).toEqual([undefined, undefined, undefined]);
  });
});
