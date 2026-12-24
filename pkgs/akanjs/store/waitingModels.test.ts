import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { ACTION_META, enumOf, STATE_META } from "akanjs/base";
import { setTestEnv } from "./store.fixture";

type Loaded = Awaited<ReturnType<typeof load>>;
let akan: Loaded;

const load = async () => {
  setTestEnv("waitingmodelstest");
  const [{ ConstantRegistry, via }, { store }, { StoreRegistry }, { StoreInstance }, { StoreLayers }] =
    await Promise.all([
      import("akanjs/constant"),
      import("./store"),
      import("./storeRegistry"),
      import("./storeInstance"),
      import("./storeLayers"),
    ]);
  return { ConstantRegistry, via, store, StoreRegistry, StoreInstance, StoreLayers };
};

beforeAll(async () => {
  akan = await load();
});

let fieldReads = 0;
const modelOf = (refName: string, suffixes: string[] = ["", "InOrg"]) => {
  const { ConstantRegistry } = akan;
  const via = ((...args: unknown[]) =>
    (akan.via as unknown as (...args: unknown[]) => unknown)(
      ...args.map((arg) =>
        typeof arg === "function" && !("modelType" in arg)
          ? (builder: unknown) => {
              fieldReads += 1;
              return (arg as (builder: unknown) => unknown)(builder);
            }
          : arg,
      ),
    )) as typeof akan.via;
  class Tag extends via((field) => ({ label: field(String) })) {}
  class File extends via((field) => ({ url: field(String) })) {}
  class Status extends enumOf(`${refName}Status`, ["draft", "done"] as const) {}
  class Input extends via((field) => ({ title: field(String), tags: field([Tag]), dueAt: field(Date).optional() })) {}
  class Obj extends via(Input, (field) => ({ status: field(Status), onHold: field(Boolean), files: field([File]) })) {}
  class Light extends via(Obj, ["title", "status"] as const, () => ({})) {}
  class Full extends via(Obj, Light, () => ({})) {}
  class Insight extends via(Full, () => ({})) {}
  const cnst = ConstantRegistry.buildModel(refName, Input, Obj, Full, Light, Insight, {});
  const slice = Object.fromEntries(suffixes.map((suffix) => [suffix, { args: [], guards: ["Public"] }]));
  return {
    refName,
    cnst,
    fetch: { serializedSignal: {} },
    serializedSignal: { slice, endpoint: {} },
  } as unknown as "typed";
};

/** What the same declaration makes on a server, where nothing waits. */
const settledOf = <T>(declare: () => T): T => {
  const { window: held } = globalThis;
  Object.defineProperty(globalThis, "window", { value: undefined, configurable: true, writable: true });
  try {
    return declare();
  } finally {
    Object.defineProperty(globalThis, "window", { value: held, configurable: true, writable: true });
  }
};

interface Opened {
  get: () => Record<string, unknown>;
  set: (patch: object) => void;
  do: Record<string, (...args: unknown[]) => Promise<void>>;
  use: Record<string, unknown>;
  slice: Record<string, { do: object; use: object; refName: string }>;
  subscribe: (listener: () => void) => () => void;
}
const open = (...stores: unknown[]) => {
  const instance = new akan.StoreInstance();
  const root = akan.StoreRegistry.merge("root", ...(stores as never[]));
  instance.addStore(root as never);
  return { st: instance as unknown as Opened, instance };
};
const register = (cls: unknown) => akan.StoreRegistry.register(cls as never) as unknown as { new (): unknown };
const waits = (st: Opened, key: string) => !Object.hasOwn(st.do, key) && !Object.hasOwn(st.use, key);

describe("a store whose model nothing has used yet", () => {
  test("costs the start of an app of 150 models no field declaration and no generated name", () => {
    const names = Array.from({ length: 150 }, (_, idx) => `budget${String.fromCharCode(65 + (idx % 26))}${idx}`);
    fieldReads = 0;
    //? In development the warning about clashing names compares every store's, the generated ones too.
    const { NODE_ENV } = process.env;
    process.env.NODE_ENV = "production";
    const { st } = open(
      ...names.map((name) =>
        register(
          class extends akan.store(modelOf(name), () => ({ [`${name}Tab`]: "all" })) {
            pickOne() {}
          },
        ),
      ),
    );
    process.env.NODE_ENV = NODE_ENV;
    expect(fieldReads).toBe(0);
    expect([Object.keys(st.use).length, Object.keys(st.do).length]).toEqual([150, 151]);

    expect(st.get().budgetA0Form).toBeTruthy();
    expect(fieldReads).toBeLessThan(10);
    expect(Object.keys(st.use).length).toBeLessThan(220);
  });

  test("answers every name the same store has on a server, each from a store that had generated nothing", () => {
    const sig = modelOf("invoice");
    const declare = () => register(class extends akan.store(sig, () => ({ invoiceTab: "all" })) {});
    const { st: whole } = open(settledOf(declare));
    const names = {
      state: Object.keys(whole.get()),
      do: Object.keys(whole.do),
      use: Object.keys(whole.use),
      slice: Object.keys(whole.slice),
    };
    expect(names.state).toContain("invoiceListInOrg");
    expect(names.do).toContain("addOrSubTagsOnInvoice");
    for (const key of names.state) expect([key, key in open(declare()).st.get()]).toEqual([key, true]);
    for (const key of names.do) expect([key, typeof open(declare()).st.do[key]]).toEqual([key, "function"]);
    for (const key of names.use) expect([key, typeof open(declare()).st.use[key]]).toEqual([key, "function"]);
    for (const key of names.slice) {
      const { st } = open(declare());
      expect(Object.keys(st.slice[key].do)).toEqual(Object.keys(whole.slice[key].do));
      expect(Object.keys(st.slice[key].use)).toEqual(Object.keys(whole.slice[key].use));
    }
  });

  test("generates nothing until then, and tells no subscriber when it does", () => {
    const { st } = open(register(class extends akan.store(modelOf("quote"), () => ({ quoteTab: "all" })) {}));
    let told = 0;
    st.subscribe(() => (told += 1));
    expect(st.get().quoteTab).toBe("all");
    expect([st.get().quoteId, st.do.openQuotePanel, "quoteFoo" in st.get()]).toEqual([undefined, undefined, false]);
    expect(waits(st, "refreshQuote") && waits(st, "quoteForm")).toBe(true);
    expect(st.get().quoteList).toMatchObject({ values: [] });
    expect(waits(st, "refreshQuote") || waits(st, "quoteForm")).toBe(false);
    expect(told).toBe(0);
  });

  test("gives a state handed out earlier the same first values, and lists every key to whoever asks for all", () => {
    const { st } = open(register(class extends akan.store(modelOf("parcel"), () => ({ parcelTab: "all" })) {}));
    const before = st.get();
    st.set({ parcelTab: "mine" });
    const form = st.get().parcelForm;
    expect(form).toBeTruthy();
    expect(before.parcelForm).toBe(form);
    expect(before.parcelTab).toBe("all");

    const { st: other } = open(register(class extends akan.store(modelOf("crate"), () => ({ crateTab: "all" })) {}));
    expect(Object.keys({ ...other.get() })).toEqual(
      expect.arrayContaining(["crateTab", "crateForm", "sortOfCrateInOrg"]),
    );
  });

  test("is written to before it was ever read", () => {
    const { st } = open(register(class extends akan.store(modelOf("label"), () => ({})) {}));
    st.set({ labelModal: "edit" });
    expect(st.get()).toMatchObject({ labelModal: "edit", labelSubmit: { times: 0 } });
  });

  test("is changed by a function given to `set`, which leaves the other models waiting", () => {
    const { st } = open(
      register(class extends akan.store(modelOf("ticket"), () => ({ ticketTab: "all" })) {}),
      register(class extends akan.store(modelOf("coupon"), () => ({ couponTab: "all" })) {}),
    );
    const set = st.set as unknown as (change: (state: Record<string, any>) => unknown) => void;
    const told: unknown[] = [];
    st.subscribe(() => told.push(st.get().ticketTab));
    set((state) => {
      state.ticketTab = "mine";
      state.ticketForm.title = "first row";
      state.ticketModal = "edit";
    });
    expect(st.get()).toMatchObject({
      ticketTab: "mine",
      ticketForm: { title: "first row", tags: [] },
      ticketModal: "edit",
      ticketSubmit: { times: 0 },
    });
    expect(told).toEqual(["mine"]);
    set((state) => {
      state.ticketTab = "all";
      return state;
    });
    expect(st.get().ticketTab).toBe("all");
    expect(waits(st, "refreshCoupon") && waits(st, "couponForm")).toBe(true);
  });

  test("runs an action of its own that calls a generated one by `this` or `super`, from another store too", async () => {
    const ran: string[] = [];
    class TaskStore extends (akan.store(modelOf("task"), () => ({ taskTab: "all" })) as unknown as new () => {
      get(): Record<string, { title?: string }>;
      setTitleOnTask(title: string): void;
    }) {
      renameTask(title: string) {
        this.setTitleOnTask(title);
        ran.push(this.get().taskForm.title ?? "");
      }
      override setTitleOnTask(title: string) {
        super.setTitleOnTask(`[${title}]`);
      }
    }
    class BoardStore extends (akan.store("waitingBoard", () => ({ boardOpen: false })) as unknown as new () => {
      setStatusOnTask: (status: string) => void;
      get: () => Record<string, { status?: string }>;
    }) {
      finish() {
        this.setStatusOnTask("done");
        ran.push(this.get().taskForm.status ?? "");
      }
    }
    const { st } = open(register(TaskStore), register(BoardStore));
    await st.do.renameTask("plan");
    await st.do.finish();
    expect(ran).toEqual(["[plan]", "done"]);
  });

  test("keeps the order stores were merged in, whichever of their names is used first", async () => {
    const ran: string[] = [];
    const generated = () => modelOf("sale");
    const early = () =>
      register(
        class extends akan.store("waitingEarly", () => ({ saleModal: "early" })) {
          refreshSale() {
            ran.push("early");
          }
        },
      );
    const late = () =>
      register(
        class extends akan.store("waitingLate", () => ({})) {
          refreshSale() {
            ran.push("late");
          }
        },
      );
    const sale = () => register(class extends akan.store(generated(), () => ({})) {});

    const first = open(early(), sale()).st;
    expect(first.get().saleModal).toBeNull();
    const last = open(sale(), late()).st;
    expect(last.get().saleForm).toBeTruthy();
    await last.do.refreshSale();
    expect(ran).toEqual(["late"]);
  });

  test("lets the longer model name win a name both generate, as when both are generated at the start", () => {
    const declare = () => [
      register(class extends akan.store(modelOf("cart", ["", "Item"]), () => ({})) {}),
      register(class extends akan.store(modelOf("cartItem", [""]), () => ({})) {}),
    ];
    const whole = open(...settledOf(declare)).instance.sliceActionRoles.get("refreshCartItem");
    const { st, instance } = open(...declare());
    expect(st.get().cartForm).toBeTruthy();
    expect(instance.sliceActionRoles.get("refreshCartItem")).toEqual(whole);
  });

  test("keeps a store's metas readable, and a library's store under the app's that extends it", () => {
    const sig = modelOf("member");
    const Shared = register(class extends akan.store(sig, () => ({ memberTab: "all" })) {});
    const App = register(
      class extends (akan.store as unknown as (...args: unknown[]) => new () => object)(
        sig,
        () => ({ memberPane: 1 }),
        Shared,
      ) {},
    );
    expect(Object.keys((Shared as unknown as { [STATE_META]: object })[STATE_META])).toContain("memberForm");
    expect(Object.keys((App as unknown as { [ACTION_META]: object })[ACTION_META])).toContain("submitMember");
    expect(open(Shared, App).st.get()).toMatchObject({ memberTab: "all", memberPane: 1, memberModal: null });
  });
});
