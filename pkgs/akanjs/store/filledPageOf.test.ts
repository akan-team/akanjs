import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { type DataList, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("filledpage");

const InvoiceInput = via((f) => ({ title: f(String) }));
const InvoiceObject = via(InvoiceInput, () => ({}));
const InvoiceLight = via(InvoiceObject, ["title"] as const, () => ({}));
const InvoiceFull = via(InvoiceObject, InvoiceLight, () => ({}));
const InvoiceInsight = via(InvoiceFull, (f) => ({ count: f(Int, { default: 0 }) }));
const constant = ConstantRegistry.buildModel(
  "invoice",
  InvoiceInput,
  InvoiceObject,
  InvoiceFull,
  InvoiceLight,
  InvoiceInsight,
  { InvoiceInput, InvoiceObject, InvoiceFull, InvoiceLight, InvoiceInsight },
);
const serializedSignal: SerializedSignal = {
  prefix: "invoice",
  endpoint: {},
  slice: { inShop: { args: [{ type: "param", name: "shop", refName: "String" }] } },
};
const idOf = (title: string) => title.padStart(24, "0");
const pass = async (ms: number) => void (await jest.advanceTimersByTimeAsync(ms));

let roots = 0;
/** Invoices 1 to `stored` in the order of their number, shown from `page`. */
const open = async (stored: number, { page = 1, limit = 2, insight = true } = {}) => {
  const server = {
    titles: Array.from({ length: stored }, (_, idx) => `${idx + 1}`),
    uncounted: 0,
    isDown: false,
    hold: null as Promise<void> | null,
  };
  const signal = stubSignal("invoice", constant, serializedSignal) as ClientSignal<"invoice">;
  const pages: number[] = [];
  const drop = (...gone: string[]) => {
    server.titles = server.titles.filter((title) => !gone.includes(title));
  };
  const invoiceInsightInShop = mock(async () => new InvoiceInsight({ count: server.titles.length + server.uncounted }));
  Object.assign(signal.fetch, {
    invoiceListInShop: async (_shop: string, skip: number, take: number) => {
      pages.push(skip / limit + 1);
      if (server.isDown) throw new Error("down");
      const rows = server.titles.slice(skip, skip + take);
      await server.hold;
      return rows.map((title) => new InvoiceLight({ id: idOf(title), title }));
    },
    invoiceInsightInShop,
    removeInvoice: async (id: string) => {
      drop(`${Number(id)}`);
      return Object.assign(new InvoiceFull({ id, title: "" }), { removedAt: new Date() });
    },
  });
  class InvoiceStore extends store(signal, () => ({})) {
    /** As an app writes it: an endpoint of its own, and the list read again. */
    async settleAll(...titles: string[]) {
      drop(...titles);
      await (this as unknown as typeof act).refreshInvoiceInShop();
    }
    async clearAll(...titles: string[]) {
      for (const title of titles) await (this as unknown as typeof act).removeInvoice(idOf(title));
      await (this as unknown as typeof act).refreshInvoiceInShop();
    }
  }
  StoreRegistry.register(InvoiceStore);
  const instance = new StoreInstance(StoreRegistry.merge(`filledRoot${(roots += 1)}`, InvoiceStore));
  const act = instance.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> };
  await act.initInvoiceInShop("a", { page, limit, insight });
  pages.length = 0;
  invoiceInsightInShop.mockClear();
  const state = () => instance.get() as unknown as { [key: string]: unknown };
  const titles = () =>
    [...(state().invoiceListInShop as DataList<{ id: string; title: string }>)].map(({ title }) => title);
  const remove = async (...gone: string[]) =>
    void (await Promise.all(gone.map((title) => act.removeInvoice(idOf(title)))));
  const paging = () => {
    const { pageOfInvoiceInShop, lastPageOfInvoiceInShop, invoiceInsightInShop } = state();
    return [pageOfInvoiceInShop, lastPageOfInvoiceInShop, (invoiceInsightInShop as { count: number }).count];
  };
  return { act, counts: invoiceInsightInShop, instance, pages, paging, remove, server, titles };
};

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  globalThis.__AKAN_SLICE_CLAIMS__ = undefined;
});

describe("a page whose last row the person removed", () => {
  test("is read again, once, where more rows wait behind it", async () => {
    const { pages, paging, remove, titles } = await open(5);
    await remove("1");
    await pass(50);
    expect([titles(), pages]).toEqual([["2"], []]);
    await remove("2");
    await pass(50);
    expect([titles(), pages, paging()]).toEqual([["3", "4"], [1], [1, 2, 3]]);
  });

  test("gives way to the page before it where it was the last", async () => {
    const { pages, paging, remove, titles } = await open(5, { page: 3 });
    await remove("5");
    await pass(50);
    expect([titles(), pages, paging()]).toEqual([["3", "4"], [2], [2, 2, 4]]);
  });

  test("stays empty without a read where no row is left at all", async () => {
    const { pages, remove, titles } = await open(2);
    await remove("1", "2");
    await pass(50);
    expect([titles(), pages]).toEqual([[], []]);
  });

  test("is read once where an action removes its rows one after another and reads the list itself", async () => {
    const { act, pages, server, titles } = await open(5);
    server.hold = new Promise((resolve) => setTimeout(resolve, 5));
    void act.clearAll("1", "2");
    await pass(50);
    expect([titles(), pages]).toEqual([["3", "4"], [1]]);
  });

  test("is filled where the list had grown by scrolling", async () => {
    const { act, pages, remove, titles } = await open(5);
    await act.loadMoreOfInvoiceInShop();
    pages.length = 0;
    await remove("1", "2", "3", "4");
    await pass(50);
    expect([titles(), pages]).toEqual([["5"], [1]]);
  });

  test("gives way to the page before it in a list that is not counted too", async () => {
    const { pages, remove, titles } = await open(3, { page: 2, insight: false });
    await remove("3");
    await pass(50);
    expect([titles(), pages]).toEqual([["1", "2"], [1]]);
  });

  test("stays where the route gave it, as the address may name it, but is filled from behind", async () => {
    const holder = { pageKey: "a", epoch: 1, queryArgs: ["a"], routed: [[["a"], 2, 2, "latest"]] };
    globalThis.__AKAN_SLICE_CLAIMS__ = {
      epoch: 1,
      shown: new Map(),
      holders: new Map([["invoiceInShop", holder]]),
    } as never;
    const last = await open(3, { page: 2 });
    await last.remove("3");
    await pass(50);
    expect([last.titles(), last.pages, last.paging()]).toEqual([[], [], [2, 1, 2]]);
    const middle = await open(5, { page: 2 });
    await middle.remove("3", "4");
    await pass(50);
    expect([middle.titles(), middle.pages]).toEqual([["5"], [2]]);
  });

  test("is removed all the same where the list cannot be read", async () => {
    const { pages, remove, server, titles } = await open(3);
    server.isDown = true;
    await remove("1", "2");
    await pass(50);
    expect(pages).toEqual([1]);
    expect(titles()).toEqual([]);
  });
});

describe("a refresh that finds its page past the end", () => {
  test("shows the last page there is, as after an action that removed many", async () => {
    const { act, counts, pages, paging, titles } = await open(7, { page: 4 });
    await act.settleAll("3", "4", "5", "6", "7");
    expect([titles(), pages, paging()]).toEqual([
      ["1", "2"],
      [4, 1],
      [1, 1, 2],
    ]);
    expect(counts).toHaveBeenCalledTimes(1);
  });

  test("reads the page that was turned to meanwhile, not the last one", async () => {
    const { act, pages, remove } = await open(5, { page: 3 });
    await remove("5");
    const turned = act.setPageOfInvoiceInShop(1);
    await act.refreshInvoiceInShop();
    await turned;
    expect(new Set(pages)).toEqual(new Set([1]));
  });

  test("reads no more where the count names rows that the list does not give", async () => {
    const { act, pages, server } = await open(0);
    server.uncounted = 3;
    await act.refreshInvoiceInShop();
    expect(pages).toEqual([1]);
  });

  test("leaves a list of another page that took its place meanwhile", async () => {
    const { act, instance, pages, server } = await open(3, { page: 2 });
    const { promise, resolve } = Promise.withResolvers<void>();
    Object.assign(server, { titles: [], hold: promise });
    const read = act.refreshInvoiceInShop();
    await pass(1);
    const empty = (instance.get() as unknown as { [key: string]: DataList<never> }).invoiceSelectionInShop;
    const invoiceInsightInShop = new InvoiceInsight({ count: 2 });
    instance.set({ queryArgsOfInvoiceInShop: ["b"], invoiceListInShop: empty, invoiceInsightInShop } as never);
    resolve();
    await read;
    await pass(50);
    expect(pages).toEqual([2]);
  });

  test("stays on a page that was asked for by its number", async () => {
    const { act, paging, titles } = await open(3);
    await act.setPageOfInvoiceInShop(5);
    await act.refreshInvoiceInShop({ page: 5 });
    expect([titles(), paging()]).toEqual([[], [5, 2, 3]]);
  });
});
