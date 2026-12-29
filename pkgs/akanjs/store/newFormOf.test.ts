import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Any, type Dayjs, dayjs, Int } from "akanjs/base";
import { deepObjectify, Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import { seedDatesOf } from "./seedDates";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("newformoftest");

const asked = { at: 0, token: 0, serial: 0 };
let isBroken = false;
const ask = (name: keyof typeof asked) => {
  if (isBroken) throw new RangeError("no default today");
  asked[name] += 1;
  return asked[name];
};

const Stay = via((f) => ({ serial: f(Int, { default: () => ask("serial") }), room: f(String, { default: "single" }) }));
const VisitInput = via((f) => ({
  title: f(String),
  memo: f(String).optional(),
  count: f(Int, { default: 3 }),
  isOpen: f(Boolean, { default: true }),
  tags: f([String]),
  labels: f([String], { default: ["a"] }),
  scores: f(Map, { of: Int, default: new Map([["a", 1]]) }),
  look: f<object | null>(Any, { default: { theme: "dark" } }).optional(),
  day: f(Date),
  leftOn: f(Date).optional(),
  dueOn: f(Date, { default: dayjs(5000) }),
  at: f(Date, { default: () => dayjs(ask("at") * 1000) }),
  token: f(String, { default: () => `token-${ask("token")}` }),
  stay: f(Stay),
}));
const VisitObject = via(VisitInput, () => ({}));
const VisitLight = via(VisitObject, ["title"] as const, () => ({}));
const VisitFull = via(VisitObject, VisitLight, () => ({}));
const VisitInsight = via(VisitFull, (f) => ({ count: f(Int, { default: 0 }) }));
const visitConstant = ConstantRegistry.buildModel(
  "blankVisit",
  VisitInput,
  VisitObject,
  VisitFull,
  VisitLight,
  VisitInsight,
  {},
);
const VISIT_ID = "aaaaaaaaaaaaaaaaaaaaaaaa";
const [day, otherDay] = [dayjs("2026-03-15"), dayjs("2026-07-01")];

interface VisitForm {
  title: string;
  count: number;
  tags: string[];
  day: Dayjs;
  at: Dayjs;
  token: string;
  stay: { serial: number; room: string };
}

const makeSignal = () => {
  const signal = stubSignal("blankVisit", visitConstant, {
    prefix: "blankVisit",
    endpoint: {},
    slice: { "": { args: [] }, InPublic: { args: [] } },
  });
  Object.assign((signal as unknown as { fetch: object }).fetch, {
    createBlankVisit: async (data: object) => new VisitFull({ ...data, id: VISIT_ID } as never),
    updateBlankVisit: async (id: string, data: object) => new VisitFull({ ...data, id } as never),
    blankVisit: async (id: string) => new VisitFull({ id, title: "stored" } as never),
    ...Object.fromEntries(
      ["", "InPublic"].flatMap((suffix) => [
        [`blankVisitList${suffix}`, async () => []],
        [`blankVisitInsight${suffix}`, async () => new VisitInsight({ count: 0 } as never)],
      ]),
    ),
  });
  return signal as ClientSignal<"blankVisit">;
};

let rootIndex = 0;
const mergedStore = (isOverLibrary = false) => {
  const signal = makeSignal();
  class LibStore extends store(signal, () => ({})) {}
  class AppStore extends store(signal, () => ({}), LibStore) {}
  rootIndex += 1;
  return StoreRegistry.merge(`newFormOfRoot${rootIndex}`, isOverLibrary ? AppStore : LibStore);
};
const makeVisits = (merged = mergedStore()) => {
  const instance = new StoreInstance(merged) as unknown as {
    get: () => { blankVisitForm: VisitForm; defaultBlankVisit: VisitForm };
    set: (state: object | ((state: { defaultBlankVisit: VisitForm }) => void)) => void;
    do: Record<string, (...args: unknown[]) => Promise<void>>;
    hasChangedForm: () => boolean;
  };
  const workedOut = ({ at, token, stay }: VisitForm) => [at.valueOf() / 1000, token, stay.serial];
  return {
    ...instance,
    do: instance.do,
    form: () => instance.get().blankVisitForm,
    held: () => instance.get().defaultBlankVisit,
    shown: () => workedOut(instance.get().blankVisitForm),
    shownDefault: () => workedOut(instance.get().defaultBlankVisit),
  };
};
type Visits = ReturnType<typeof makeVisits>;
const lastAsked = () => [asked.at, `token-${asked.token}`, asked.serial];

/** Opens a new form as a button or a page does, from a whole model that holds what its caller named. */
const open = async (visits: Visits, named: object = {}, option: object = {}) => {
  const seeded = new VisitFull().set(named as never);
  await visits.do.newBlankVisit(seeded, { seedDates: seedDatesOf(VisitFull, named, seeded), ...option });
};

beforeEach(() => {
  isBroken = false;
  Object.assign(asked, { at: 0, token: 0, serial: 0 });
});

/** Every way a blank form begins. */
const beginnings: [string, (visits: Visits) => Promise<void>][] = [
  ["new<Model>", async (visits) => visits.do.newBlankVisit()],
  ["reset<Model>", async (visits) => visits.do.resetBlankVisit()],
  [
    "create<Model>InForm, once it landed",
    async (visits) => {
      await visits.do.newBlankVisit({ title: "typed" });
      await visits.do.createBlankVisitInForm();
    },
  ],
  [
    "update<Model>InForm, once it landed",
    async (visits) => {
      await visits.do.editBlankVisit(VISIT_ID);
      await visits.do.updateBlankVisitInForm();
    },
  ],
];

describe("a default worked out by a function", () => {
  test.each(beginnings)("is asked anew by %s, and `default<Model>` stays what it was", async (_name, begin) => {
    const visits = makeVisits();
    const held = visits.held();
    await begin(visits);
    const first = visits.shown();
    expect(first).toEqual(lastAsked());
    expect(asked.token).toBeGreaterThan(2);
    await begin(visits);
    expect(visits.shown()).not.toEqual(first);
    expect(visits.shown()).toEqual(lastAsked());
    expect(visits.form()).toMatchObject({ title: "", count: 3, tags: [], stay: { room: "single" } });
    expect(visits.held()).toBe(held);
    expect(visits.shownDefault()).toEqual([2, "token-2", 2]);
  });

  test("is asked once for each form, and not at all for a field that is given", async () => {
    const visits = makeVisits();
    const before = { ...asked };
    await visits.do.newBlankVisit();
    expect(asked).toEqual({ at: before.at + 1, token: before.token + 1, serial: before.serial + 1 });
    await visits.do.newBlankVisit({ token: "mine", at: dayjs(5000), stay: { serial: 9, room: "twin" } });
    expect(asked).toEqual({ at: before.at + 1, token: before.token + 1, serial: before.serial + 1 });
    expect(visits.shown()).toEqual([5, "mine", 9]);
  });

  test("is asked anew for a button's form, a date too", async () => {
    const visits = makeVisits();
    await open(visits);
    const first = visits.shown();
    expect(first[0]).toBe(asked.at);
    await open(visits);
    expect(visits.shown().filter((value, idx) => value === first[idx])).toEqual([]);
    expect(visits.shown()[0]).toBe(asked.at);
  });

  test("leaves an open form alone while the list is read again with another default", async () => {
    const visits = makeVisits();
    await visits.do.newBlankVisit({ title: "typed" });
    const opened = visits.form();
    await visits.do.initBlankVisit({ default: { token: "app" } });
    expect(visits.form()).toBe(opened);
    expect(visits.hasChangedForm()).toBe(false);
  });

  test("that fails leaves the form the ones worked out before, and says so", async () => {
    const said = spyOn(Logger, "warn").mockImplementation(() => undefined);
    try {
      const visits = makeVisits();
      isBroken = true;
      await visits.do.newBlankVisit({ title: "typed" });
      expect(visits.shown()).toEqual([2, "token-2", 2]);
      expect(visits.form().title).toBe("typed");
      expect(said.mock.calls.map(([text]) => String(text))).toEqual([
        expect.stringMatching(/^A default of blankVisit failed.*no default today/),
      ]);
      isBroken = false;
      await visits.do.resetBlankVisit();
      expect(visits.shown()).toEqual(lastAsked());
    } finally {
      said.mockRestore();
    }
  });

  test("is asked anew in a store over a library's, and apart in each instance of a store", async () => {
    const merged = mergedStore(true);
    const [first, second] = [makeVisits(merged), makeVisits(merged)];
    await first.do.initBlankVisit({ default: { token: "first" } });
    await first.do.newBlankVisit();
    expect(first.form().token).toBe("first");
    await second.do.newBlankVisit();
    expect(second.shown()).toEqual(lastAsked());
  });
});

describe("a default the app gave", () => {
  test.each(beginnings)("by `init<Model>` is what %s begins with", async (_name, begin) => {
    const visits = makeVisits();
    const { at, token } = visits.held();
    await visits.do.initBlankVisit({ default: { at, token, title: "given" } });
    await begin(visits);
    expect(visits.form()).toMatchObject({ title: "given", token: "token-2" });
    expect(visits.form().at.valueOf()).toBe(2000);
    expect(visits.form().stay.serial).toBe(asked.serial);
    await visits.do.initBlankVisit();
    await begin(visits);
    expect(visits.shown()).toEqual(lastAsked());
  });

  test("as a whole model to `init<Model>` stays whole, its dates too", async () => {
    const visits = makeVisits();
    const copied = new VisitFull({ title: "copied", day } as never) as unknown as VisitForm;
    await visits.do.initBlankVisit({ default: copied });
    await visits.do.newBlankVisit();
    expect(visits.form()).toMatchObject({ title: "copied", token: copied.token });
    expect([visits.form().day.valueOf(), visits.form().at.valueOf()]).toEqual([day.valueOf(), copied.at.valueOf()]);
  });

  test("by `setDefault` stays for the forms after it, and by `partial` for its own form alone", async () => {
    const visits = makeVisits();
    await visits.do.newBlankVisit({ token: "kept" }, { setDefault: true });
    await visits.do.newBlankVisit({ at: dayjs(5000) });
    expect(visits.shown()).toEqual([5, "kept", asked.serial]);
    await visits.do.newBlankVisit({ stay: { serial: 9, room: "twin" } }, { setDefault: true });
    await visits.do.resetBlankVisit();
    expect(visits.shown()).toEqual([asked.at, "kept", 9]);
  });

  test("by setting `default<Model>` itself stays whole", async () => {
    const visits = makeVisits();
    visits.set({ defaultBlankVisit: new VisitFull({ token: "set" } as never) });
    const set = visits.shownDefault();
    await visits.do.newBlankVisit();
    expect(visits.shown()).toEqual(set);
  });

  const inPlace: [string, (visits: Visits, fields: object) => unknown][] = [
    ["by assigning to it", (visits, fields) => Object.assign(visits.held(), fields)],
    [
      "by its own `set`, handed back to `setDefault<Model>`",
      (visits, fields) => {
        const held = visits.held() as unknown as { set: (fields: object) => object };
        return visits.do.setDefaultBlankVisit(held.set(fields));
      },
    ],
  ];
  test.each(inPlace)("by changing `default<Model>` in place, %s, counts for the fields changed", async (_, change) => {
    const visits = makeVisits();
    await change(visits, { title: "changed", day, token: "mine" });
    await visits.do.newBlankVisit();
    expect(visits.form()).toMatchObject({ title: "changed", token: "mine", count: 3 });
    expect(visits.form().day.valueOf()).toBe(day.valueOf());
    expect([visits.shown()[0], visits.shown()[2]]).toEqual([asked.at, asked.serial]);
    await visits.do.newBlankVisit({ count: 5 }, { setDefault: true });
    await visits.do.resetBlankVisit();
    expect(visits.form()).toMatchObject({ title: "changed", token: "mine", count: 5 });
    expect([visits.shown()[0], visits.shown()[2]]).toEqual([asked.at, asked.serial]);
  });

  test("to the `init` of a named slice is what a form opened with no slice name begins with", async () => {
    const visits = makeVisits();
    await visits.do.initBlankVisitInPublic({ default: { title: "public" } });
    await visits.do.newBlankVisit();
    expect(visits.form().title).toBe("public");
    expect(visits.shown()).toEqual(lastAsked());
  });
});

describe("a value that no function works out", () => {
  const blank = {
    ...{ title: "", memo: null, count: 3, isOpen: true, tags: [], labels: ["a"], look: { theme: "dark" } },
    ...{ scores: new Map([["a", 1]]), day: dayjs(-1), leftOn: null, dueOn: dayjs(5000) },
  };
  type Field = keyof typeof blank;
  const plain: [Field, unknown][] = [
    ...(["title", "memo", "count", "isOpen", "tags", "labels", "scores", "look"] as const).flatMap(
      (field): [Field, unknown][] => [
        [field, null],
        [field, undefined],
      ],
    ),
    ...([
      ["title", "t"],
      ["memo", ""],
      ["count", 0],
      ["isOpen", false],
      ["tags", ["z"]],
      ["labels", []],
      ["scores", new Map([["q", 2]])],
      ["look", { theme: "light" }],
    ] as [Field, unknown][]),
  ];
  const dates = (["day", "leftOn", "dueOn"] as const).flatMap((field): [Field, unknown][] => [
    [field, day],
    [field, null],
    [field, undefined],
  ]);
  const shownIn = (visits: Visits, field: Field) =>
    valueOf((visits.form() as unknown as Record<Field, unknown>)[field]);
  const valueOf = (value: unknown) =>
    value instanceof Map ? [...value] : deepObjectify(value as object, { serializable: true, convertDate: "number" });
  /** What a form shows of the value, by who gave it and who opens the form. */
  const shownBy = async (field: Field, value: unknown) => {
    const given = { [field]: value };
    const shown = async (...steps: ((visits: Visits) => unknown)[]) => {
      const visits = makeVisits();
      for (const step of steps) await step(visits);
      return shownIn(visits, field);
    };
    const begin = (visits: Visits) => visits.do.newBlankVisit();
    return {
      byNew: [
        await shown((visits) => visits.do.newBlankVisit(given)),
        await shown((visits) => visits.do.newBlankVisit(given, { setDefault: true }), begin),
        await shown((visits) => visits.do.initBlankVisit({ default: given }), begin),
        await shown((visits) => visits.set({ defaultBlankVisit: new VisitFull().set(given as never) }), begin),
      ],
      byButton: [
        await shown((visits) => visits.do.initBlankVisit({ default: given }), open),
        await shown((visits) => visits.set({ defaultBlankVisit: new VisitFull().set(given as never) }), open),
      ],
      bySeed: [
        await shown((visits) => open(visits, given)),
        await shown(
          (visits) => open(visits, given, { setDefault: true }),
          (visits) => visits.do.resetBlankVisit(),
        ),
      ],
    };
  };

  test.each(plain)(
    "%s given as %p shows in a form of `new<Model>` and of a seed, not of a button",
    async (field, value) => {
      const [given, own] = [valueOf(value), valueOf(blank[field])];
      expect(await shownBy(field, value)).toEqual({
        byNew: [given, given, given, given],
        byButton: [own, own],
        bySeed: [given, given],
      });
    },
  );

  test.each(dates)(
    "%s given as %p shows in a form of `new<Model>` and of a button, and one of a seed in its own form alone",
    async (field, value) => {
      const [given, own] = [valueOf(value), valueOf(blank[field])];
      expect(await shownBy(field, value)).toEqual({
        byNew: [given, given, given, given],
        byButton: [given, given],
        bySeed: [value ? given : own, own],
      });
    },
  );
});

describe("what a button or a page opens", () => {
  const inPublic = { sliceName: "blankVisitInPublic" };

  test("shows the date `init<Model>` gave, also after a page kept its seed as the default", async () => {
    const visits = makeVisits();
    await visits.do.initBlankVisit({ default: { day } });
    await open(visits, { title: "seeded", day: otherDay }, { setDefault: true });
    await open(visits);
    expect([visits.form().title, visits.form().day.valueOf()]).toEqual(["", day.valueOf()]);
  });

  test("has a token of its own after the app set `default<Model>`, whole or in one field", async () => {
    const visits = makeVisits();
    const tokens: string[] = [];
    const openTwo = async () => {
      for (const _ of ["one", "two"]) {
        await open(visits);
        tokens.push(visits.form().token);
      }
    };
    visits.set({ defaultBlankVisit: new VisitFull({ title: "set" } as never) });
    await openTwo();
    visits.set((state) => {
      state.defaultBlankVisit.title = "written";
    });
    await openTwo();
    expect(new Set(tokens).size).toBe(4);
  });

  test("shows nothing in a named slice of what its `init` was given, perhaps for another list", async () => {
    const visits = makeVisits();
    await visits.do.initBlankVisitInPublic({ default: { title: "project a", day } });
    await open(visits, {}, inPublic);
    expect([visits.form().title, visits.form().day.valueOf()]).toEqual(["", -1]);
  });

  test("begins again with its seed after a save, also once the slice's `init` was given a default", async () => {
    const visits = makeVisits();
    await open(visits, { title: "seeded" }, { setDefault: true, ...inPublic });
    await visits.do.initBlankVisitInPublic({ default: { title: "public" } });
    await visits.do.createBlankVisitInForm(inPublic);
    expect(visits.form().title).toBe("seeded");
  });

  test("shows the date `init<Model>` gave for one that a whole model was left without", async () => {
    const visits = makeVisits();
    await visits.do.initBlankVisit({ default: { day } });
    await visits.do.newBlankVisit(new VisitFull().set({ title: "typed" } as never));
    expect([visits.form().title, visits.form().day.valueOf()]).toEqual(["typed", day.valueOf()]);
  });
});
