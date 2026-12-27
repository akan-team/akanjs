import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { type Dayjs, dayjs, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("formdefaultstest");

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
  count: f(Int, { default: 3 }),
  at: f(Date, { default: () => dayjs(ask("at") * 1000) }),
  token: f(String, { default: () => `token-${ask("token")}` }),
  stay: f(Stay),
  tags: f([String]),
}));
const VisitObject = via(VisitInput, () => ({}));
const VisitLight = via(VisitObject, ["title"] as const, () => ({}));
const VisitFull = via(VisitObject, VisitLight, () => ({}));
const VisitInsight = via(VisitFull, (f) => ({ count: f(Int, { default: 0 }) }));
const visitConstant = ConstantRegistry.buildModel(
  "defaultVisit",
  VisitInput,
  VisitObject,
  VisitFull,
  VisitLight,
  VisitInsight,
  {},
);
const VISIT_ID = "aaaaaaaaaaaaaaaaaaaaaaaa";

interface VisitForm {
  title: string;
  count: number;
  at: Dayjs;
  token: string;
  stay: { serial: number; room: string };
  tags: string[];
}

const makeSignal = () => {
  const signal = stubSignal("defaultVisit", visitConstant, {
    prefix: "defaultVisit",
    endpoint: {},
    slice: { "": { args: [] }, InPublic: { args: [] }, InSelf: { args: [] } },
  });
  Object.assign((signal as unknown as { fetch: object }).fetch, {
    createDefaultVisit: async (data: object) => new VisitFull({ ...data, id: VISIT_ID } as never),
    updateDefaultVisit: async (id: string, data: object) => new VisitFull({ ...data, id } as never),
    defaultVisit: async (id: string) => new VisitFull({ id, title: "stored" } as never),
    ...Object.fromEntries(
      ["", "InPublic", "InSelf"].flatMap((suffix) => [
        [`defaultVisitList${suffix}`, async () => []],
        [`defaultVisitInsight${suffix}`, async () => new VisitInsight({ count: 0 } as never)],
      ]),
    ),
  });
  return signal as ClientSignal<"defaultVisit">;
};

let rootIndex = 0;
const makeVisits = () => {
  class VisitStore extends store(makeSignal(), () => ({})) {}
  rootIndex += 1;
  const instance = new StoreInstance(StoreRegistry.merge(`formDefaultsRoot${rootIndex}`, VisitStore)) as unknown as {
    get: () => { defaultVisitForm: VisitForm; defaultDefaultVisit: VisitForm };
    set: (state: object) => void;
    do: Record<string, (...args: unknown[]) => Promise<void>>;
    hasChangedForm: () => boolean;
  };
  const shown = ({ at, token, stay }: VisitForm) => [at.valueOf() / 1000, token, stay.serial];
  return {
    ...instance,
    do: instance.do,
    form: () => instance.get().defaultVisitForm,
    held: () => instance.get().defaultDefaultVisit,
    shown: () => shown(instance.get().defaultVisitForm),
    shownDefault: () => shown(instance.get().defaultDefaultVisit),
  };
};
type Visits = ReturnType<typeof makeVisits>;

beforeEach(() => {
  isBroken = false;
  Object.assign(asked, { at: 0, token: 0, serial: 0 });
});

/** Opens a new form from a whole model, as a button or a page does. */
const open = async (visits: Visits, seed: Partial<VisitForm>, option: object = {}) =>
  visits.do.newDefaultVisit(new VisitFull().set(seed as never), { ...option, seeded: Object.keys(seed) });

/** Every way a blank form begins. */
const beginnings: [string, (visits: Visits) => Promise<void>][] = [
  ["new<Model>", async (visits) => visits.do.newDefaultVisit()],
  ["reset<Model>", async (visits) => visits.do.resetDefaultVisit()],
  [
    "create<Model>InForm, once it landed",
    async (visits) => {
      await visits.do.newDefaultVisit({ title: "typed" });
      await visits.do.createDefaultVisitInForm();
    },
  ],
  [
    "update<Model>InForm, once it landed",
    async (visits) => {
      await visits.do.editDefaultVisit(VISIT_ID);
      await visits.do.updateDefaultVisitInForm();
    },
  ],
];

describe("a default worked out by a function", () => {
  test("is asked by the store as it is made, and a form drawn from it stays as it was drawn", async () => {
    const visits = makeVisits();
    const [form, held] = [visits.form(), visits.held()];
    expect([visits.shown(), visits.shownDefault()]).toEqual([
      [1, "token-1", 1],
      [2, "token-2", 2],
    ]);
    await visits.do.initDefaultVisit();
    expect(visits.form()).toBe(form);
    expect(held).toBeInstanceOf(VisitFull);
    expect(visits.shown()).toEqual([1, "token-1", 1]);
  });

  test.each(beginnings)("is asked anew by %s, and `default<Model>` stays what it was", async (_name, begin) => {
    const visits = makeVisits();
    const held = visits.held();
    await begin(visits);
    const first = visits.shown();
    expect(first).toEqual([asked.at, `token-${asked.token}`, asked.serial]);
    expect(asked.token).toBeGreaterThan(2);
    await begin(visits);
    expect(visits.shown()).not.toEqual(first);
    expect(visits.shown()).toEqual([asked.at, `token-${asked.token}`, asked.serial]);
    expect(visits.form()).toMatchObject({ title: "", count: 3, tags: [], stay: { room: "single" } });
    expect(visits.held()).toBe(held);
    expect(visits.shownDefault()).toEqual([2, "token-2", 2]);
  });

  test("is asked once for each form, and not at all for a field that is given", async () => {
    const visits = makeVisits();
    const before = { ...asked };
    await visits.do.newDefaultVisit();
    expect(asked).toEqual({ at: before.at + 1, token: before.token + 1, serial: before.serial + 1 });
    await visits.do.newDefaultVisit({ token: "mine", at: dayjs(5000), stay: { serial: 9, room: "twin" } });
    expect(asked).toEqual({ at: before.at + 1, token: before.token + 1, serial: before.serial + 1 });
    expect(visits.shown()).toEqual([5, "mine", 9]);
    await visits.do.newDefaultVisit({ token: undefined });
    expect(visits.form().token).toBe(`token-${before.token + 2}`);
  });

  test("leaves an open form alone while the list is read again with another default", async () => {
    const visits = makeVisits();
    await visits.do.newDefaultVisit({ title: "typed" });
    const open = visits.form();
    await visits.do.initDefaultVisit({ default: { token: "app" } });
    expect(visits.form()).toBe(open);
    expect(visits.hasChangedForm()).toBe(false);
  });

  test("that fails leaves the form the one worked out before, and says so", async () => {
    const said = spyOn(Logger, "warn").mockImplementation(() => undefined);
    try {
      const visits = makeVisits();
      isBroken = true;
      await visits.do.newDefaultVisit({ title: "typed" });
      expect(visits.shown()).toEqual([2, "token-2", 2]);
      expect(visits.form().title).toBe("typed");
      expect(
        said.mock.calls.map(([text]) => String(text).match(/^The default of defaultVisit\.(\w+) failed/)?.[1]),
      ).toEqual(["at", "token", "stay"]);
    } finally {
      said.mockRestore();
    }
  });
});

describe("a default the app gave", () => {
  test.each(beginnings)("by `init<Model>` is what %s begins with", async (_name, begin) => {
    const visits = makeVisits();
    const { at, token } = visits.held();
    await visits.do.initDefaultVisit({ default: { at, token, title: "given" } });
    await begin(visits);
    expect(visits.form()).toMatchObject({ title: "given", token: "token-2" });
    expect(visits.form().at.valueOf()).toBe(2000);
    expect(visits.form().stay.serial).toBe(asked.serial);
    await visits.do.initDefaultVisit();
    await begin(visits);
    expect(visits.form().token).toBe(`token-${asked.token}`);
  });

  test("by `setDefault` stays for the forms after it, and by `partial` for its own form alone", async () => {
    const visits = makeVisits();
    await visits.do.newDefaultVisit({ token: "kept" }, { setDefault: true });
    await visits.do.newDefaultVisit({ at: dayjs(5000) });
    expect(visits.shown()).toEqual([5, "kept", asked.serial]);
    await visits.do.newDefaultVisit({ stay: { serial: 9, room: "twin" } }, { setDefault: true });
    await visits.do.resetDefaultVisit();
    expect(visits.shown()).toEqual([asked.at, "kept", 9]);
  });

  test("by setting `default<Model>` itself stays whole", async () => {
    const visits = makeVisits();
    visits.set({ defaultDefaultVisit: new VisitFull({ token: "set" } as never) });
    const set = visits.shownDefault();
    await visits.do.newDefaultVisit();
    expect(visits.shown()).toEqual(set);
  });
});

describe("a new form filled from a whole model, as the shell opens one", () => {
  test("asks each default once, and shows a date its seed named", async () => {
    const visits = makeVisits();
    const before = asked.token;
    await open(visits, { title: "typed" });
    expect(asked.token).toBe(before + 1);
    expect(visits.shown()).toEqual([asked.at, `token-${asked.token}`, asked.serial]);
    await open(visits, { at: dayjs(5000) });
    expect(visits.form().at.valueOf()).toBe(5000);
  });

  test("keeps what `init<Model>` gave where the seed names nothing", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisit({ default: { token: "app", at: dayjs(7000), title: "app", tags: ["app"] } });
    await open(visits, { at: dayjs(5000), tags: ["seed"] });
    expect(visits.shown()).toEqual([5, "app", asked.serial]);
    expect(visits.form()).toMatchObject({ title: "app", tags: ["seed"], count: 3 });
  });

  test("keeps a default the app set from a record, without that record's id", async () => {
    const visits = makeVisits();
    visits.set({ defaultDefaultVisit: new VisitFull({ id: VISIT_ID, title: "copied" } as never) });
    await open(visits, { tags: ["seed"] });
    expect(visits.form()).toMatchObject({ id: new VisitFull().id, title: "copied", tags: ["seed"] });
  });

  test("fills from the model what the app left out as it set `default<Model>` itself", async () => {
    const visits = makeVisits();
    visits.set({ defaultDefaultVisit: { title: "set" } });
    await open(visits, { tags: ["seed"] });
    expect(visits.form()).toMatchObject({ title: "set", tags: ["seed"], count: 3 });
    expect(visits.shown()).toEqual([asked.at, `token-${asked.token}`, asked.serial]);
  });

  test("with `setDefault` begins again with its seed after a save, and asks the rest anew", async () => {
    const visits = makeVisits();
    await open(visits, { title: "seeded", token: "seed" }, { setDefault: true });
    const [openedAt] = visits.shown();
    await visits.do.createDefaultVisitInForm();
    expect(visits.form()).toMatchObject({ title: "seeded", token: "seed" });
    expect(visits.shown()).toEqual([asked.at, "seed", asked.serial]);
    expect(visits.shown()[0]).not.toBe(openedAt);
  });

  test("does not take over the seed of the page before it, but does take what `init<Model>` gave", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisit({ default: { token: "app" } });
    await open(visits, { title: "seeded", at: dayjs(5000) }, { setDefault: true });
    await open(visits, {}, { setDefault: true });
    expect(visits.form().title).toBe("");
    expect(visits.shown()).toEqual([asked.at, "app", asked.serial]);
  });
});

describe("a default given to the `init` of a named slice", () => {
  const inPublic = { sliceName: "defaultVisitInPublic" };
  /** The title and the count a form begins with, opened under that slice's name or under none. */
  const begun = async (visits: Visits, option: object = {}) => {
    await visits.do.newDefaultVisit({}, option);
    return [visits.form().title, visits.form().count];
  };

  test("is what a form of that slice begins with, and returns to after a save", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisitInPublic({ default: { title: "public", token: "app" } });
    expect(await begun(visits, inPublic)).toEqual(["public", 3]);
    expect(visits.form().token).toBe("app");
    await visits.do.setTitleOnDefaultVisit("typed");
    await visits.do.createDefaultVisitInForm(inPublic);
    expect([visits.form().title, visits.form().token]).toEqual(["public", "app"]);
    expect(await begun(visits, { sliceName: "defaultVisitInSelf" })).toEqual(["", 3]);
  });

  test("still reaches a form opened with no slice name, as it did when it was written there alone", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisitInPublic({ default: { title: "public" } });
    expect(await begun(visits)).toEqual(["public", 3]);
    await visits.do.resetDefaultVisit();
    expect(visits.form().title).toBe("public");
  });

  test("covers in the root's own default the fields it names, and leaves the rest", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisit({ default: { title: "root", count: 8 } });
    await visits.do.initDefaultVisitInPublic({ default: { title: "public" } });
    expect(await begun(visits)).toEqual(["public", 8]);
    expect(await begun(visits, inPublic)).toEqual(["public", 3]);
  });

  test("is taken back by an `init` that gives none, in the slice and in the root", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisitInPublic({ default: { title: "public" } });
    await visits.do.initDefaultVisitInSelf();
    expect([await begun(visits), await begun(visits, inPublic)]).toEqual([
      ["", 3],
      ["public", 3],
    ]);
    await visits.do.initDefaultVisitInPublic();
    expect(await begun(visits, inPublic)).toEqual(["", 3]);
  });

  test("leaves alone, also as it is taken back, what the app gave the root and what it set in the slice", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisit({ default: { title: "root" } });
    await visits.do.newDefaultVisit({ count: 5 }, { setDefault: true, ...inPublic });
    await visits.do.initDefaultVisitInPublic();
    expect(await begun(visits)).toEqual(["root", 3]);
    expect(await begun(visits, inPublic)).toEqual(["", 5]);
    await visits.do.initDefaultVisitInPublic({ default: { title: "public" } });
    expect(await begun(visits, inPublic)).toEqual(["public", 5]);
    await visits.do.initDefaultVisitInPublic();
    expect(await begun(visits, inPublic)).toEqual(["", 5]);
  });

  test("the root's own `init` replaces whole, as before", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisitInPublic({ default: { title: "public" } });
    await visits.do.initDefaultVisit({ default: { count: 8 } });
    expect(await begun(visits)).toEqual(["", 8]);
    expect(await begun(visits, inPublic)).toEqual(["public", 3]);
  });

  test("reaches a button or a page of that slice, and none of the root", async () => {
    const visits = makeVisits();
    const given = { title: "public", count: 8, at: dayjs(5000), token: "public", tags: ["public"] };
    await visits.do.initDefaultVisitInPublic({ default: given });
    await open(visits, {});
    expect(visits.form()).toMatchObject({ title: "", count: 3, tags: [] });
    expect(visits.shown()).toEqual([asked.at, `token-${asked.token}`, asked.serial]);
    await open(visits, {}, inPublic);
    expect(visits.form()).toMatchObject({ title: "public", count: 8, tags: ["public"] });
    expect(visits.shown()).toEqual([5, "public", asked.serial]);
  });

  test("leaves a button of the root what the root was given, which comes back once it is taken away", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisit({ default: { title: "root" } });
    await visits.do.initDefaultVisitInPublic({ default: { title: "public", count: 8 } });
    await open(visits, {});
    expect(visits.form()).toMatchObject({ title: "root", count: 3 });
    await visits.do.initDefaultVisitInSelf({ default: { title: "self" } });
    expect(await begun(visits)).toEqual(["self", 3]);
    await visits.do.initDefaultVisitInSelf();
    expect(await begun(visits)).toEqual(["root", 3]);
  });

  test("does not stay in the root by a page's seed, neither after a save nor for the next form", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisitInPublic({ default: { title: "public", token: "public" } });
    await open(visits, { count: 5 }, { setDefault: true });
    expect(visits.form()).toMatchObject({ title: "", count: 5 });
    await visits.do.createDefaultVisitInForm();
    expect(visits.form()).toMatchObject({ title: "", count: 5, token: `token-${asked.token}` });
    expect(await begun(visits)).toEqual(["", 5]);
    await visits.do.initDefaultVisitInPublic();
    expect(await begun(visits)).toEqual(["", 5]);
  });

  test("does not become the root's own by a `setDefault` with no slice name", async () => {
    const visits = makeVisits();
    await visits.do.initDefaultVisitInPublic({ default: { title: "public" } });
    await visits.do.newDefaultVisit({ count: 5 }, { setDefault: true });
    expect(await begun(visits)).toEqual(["public", 5]);
    await open(visits, {});
    expect(visits.form()).toMatchObject({ title: "", count: 5 });
    await visits.do.initDefaultVisitInPublic();
    expect(await begun(visits)).toEqual(["", 5]);
  });
});
