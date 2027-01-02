import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import { until } from "../test/until";
import {
  bobSignsIn,
  Desk,
  inAnotherTab,
  type Move,
  OTHER,
  Paper,
  sessionEnds,
  signsIn,
  signsOut,
  STORED,
  tokenOf,
  tokenWith,
} from "./heldForms.fixture";

const { resetAuth, setAuth } = await import("../client/cookie");

beforeAll(() => {
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  resetEnvCache();
});
afterAll(() => {
  delete process.env.AKAN_PUBLIC_RENDER_ENV;
  resetEnvCache();
});

const ann = () => tokenOf("ann");
const annSignsIn = signsIn(ann);
const openNew = async (desk: Desk) => {
  void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
  await desk.settle();
};
const openStored = async (desk: Desk) => await desk.edit(STORED, { draftScope: `id:${STORED}` });
const forms = [
  ["a new form", openNew],
  ["the form of a record", openStored],
] as const;
const visitors = [
  ["with no token", () => ""],
  ["with a token that names nobody", () => tokenWith({ role: "guest" })],
] as const;
const cases = forms.flatMap(([form, open]) => visitors.map(([who, token]) => [form, who, open, token] as const));

describe.each(cases)("the draft of %s that a visitor %s began", (_, __, open, token) => {
  test.each([
    ["here", annSignsIn],
    ["in another tab", inAnotherTab(ann)],
  ])("is theirs who signed in %s, and nothing of it is left to the next visitor", async (_, move) => {
    using desk = new Desk(token());
    await open(desk);
    desk.type("of a visitor");
    desk.kept();
    await move(desk);
    expect(desk.kept()).toEqual([["ann", "of a visitor"]]);
    desk.type("of ann");
    expect(desk.kept()).toEqual([["ann", "of ann"]]);
    void desk.run("newHeldPaper");
    await signsOut(desk);
    desk.page.jwt = token();
    await open(desk);
    expect(desk.form.body).toBe("");
    expect(desk.kept()).toEqual([]);
  });

  test("goes as its person signs out on a later page", async () => {
    using first = new Desk(token());
    await open(first);
    first.type("of a visitor");
    await annSignsIn(first);
    first.type("of ann");
    using later = first.reopened(ann());
    await signsOut(later);
    using next = later.reopened(token());
    await open(next);
    expect(next.form.body).toBe("");
    expect(next.kept()).toEqual([]);
  });

  test("is there for them as they open the form again, after a reload too", async () => {
    using first = new Desk(token());
    await open(first);
    first.type("of a visitor");
    await annSignsIn(first);
    first.type("of ann");
    first.kept();
    void first.run("newHeldPaper");
    await open(first);
    expect(first.form.body).toBe("of ann");
    using later = first.reopened(ann());
    await open(later);
    expect(later.form.body).toBe("of ann");
    expect(later.kept()).toEqual([["ann", "of ann"]]);
  });

  test("is theirs where the write still waited as they signed in, and where it falls due after", async () => {
    using desk = new Desk(token());
    await open(desk);
    desk.type("of a visitor");
    await annSignsIn(desk);
    expect(desk.stored().filter(([key]) => key.startsWith("akan.draft.heldforms."))).toHaveLength(1);
    desk.type("of ann");
    await until(() => desk.stored().some(([, value]) => value.includes("of ann")), 5_000, 10);
    expect(desk.kept()).toEqual([["ann", "of ann"]]);
  });

  test("is theirs where the form brought it back and nobody typed since", async () => {
    using first = new Desk(token());
    await open(first);
    first.type("of a visitor");
    using later = first.reopened(token());
    await open(later);
    expect(later.form.body).toBe("of a visitor");
    await annSignsIn(later);
    expect(later.kept()).toEqual([["ann", "of a visitor"]]);
    void later.run("newHeldPaper");
    await open(later);
    expect(later.form.body).toBe("of a visitor");
  });

  test("is as old for them as it was, until they type", async () => {
    const savedAt = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
    using first = new Desk(token());
    await open(first);
    first.type("of a visitor");
    first.kept();
    const [[key, raw] = ["", ""]] = first.stored().filter(([key]) => key.startsWith("akan.draft.heldforms."));
    window.localStorage.setItem(key, JSON.stringify({ ...(JSON.parse(raw) as object), savedAt }));
    using later = first.reopened(token());
    await open(later);
    await annSignsIn(later);
    const ages = () => later.stored().flatMap(([, value]) => /"savedAt":"([^"]+)"/.exec(value)?.[1] ?? []);
    expect(ages()).toEqual([savedAt]);
    later.type("of ann");
    expect(later.kept()).toEqual([["ann", "of ann"]]);
    expect(ages()).not.toEqual([savedAt]);
  });

  test("waits for them once their session ended by itself", async () => {
    using desk = new Desk(token());
    await open(desk);
    await annSignsIn(desk);
    desk.type("of ann");
    await sessionEnds(desk);
    desk.type("of ann, and more");
    expect(desk.kept()).toEqual([["ann", "of ann, and more"]]);
    using next = desk.reopened("");
    await open(next);
    expect(next.form.body).toBe("");
    await annSignsIn(next);
    await next.run("restoreHeldPaperFormDraft");
    expect(next.form.body).toBe("of ann, and more");
  });

  test("is not kept where nobody typed", async () => {
    using desk = new Desk(token());
    await open(desk);
    await annSignsIn(desk);
    expect(desk.kept()).toEqual([]);
  });

  test.each([
    ["has gone once the save that was under way is through", "answer", undefined, []],
    ["is theirs as the save that was under way fails", "refuse", undefined, [["ann", "of a visitor"]]],
    ["has gone as the save fails after they reset the form", "refuse", "resetHeldPaper", []],
  ] as const)("%s", async (_, how, meanwhile, kept) => {
    using desk = new Desk(token());
    await open(desk);
    desk.type("of a visitor");
    const saving = desk.run("submitHeldPaper").catch(() => undefined);
    await annSignsIn(desk);
    if (meanwhile) void desk.run(meanwhile);
    await desk.settle(how);
    await saving;
    expect(desk.kept()).toEqual(kept.map(([who, body]) => [who, body]));
  });

  test("has gone with a save that was under way, also where they opened another form meanwhile", async () => {
    using desk = new Desk(token());
    await open(desk);
    desk.type("of a visitor");
    const saving = desk.run("submitHeldPaper");
    await annSignsIn(desk);
    void desk.run("newHeldPaper");
    await desk.settle();
    await saving;
    expect(desk.kept()).toEqual([]);
  });

  test("leaves what another tab kept under the same key where it is", async () => {
    using desk = new Desk(token());
    await open(desk);
    desk.type("of a visitor");
    desk.kept();
    const [[key, raw] = ["", ""]] = desk.stored().filter(([key]) => key.startsWith("akan.draft.heldforms."));
    const other = { ...(JSON.parse(raw) as object), savedAt: "2027-01-01T00:00:00.000Z", form: { body: "of a tab" } };
    window.localStorage.setItem(key, JSON.stringify(other));
    await annSignsIn(desk);
    expect(desk.kept()).toContainEqual(["ann", "of a visitor"]);
    expect(window.localStorage.getItem(key) ?? '"of a tab"').toContain('"of a tab"');
  });

  test("holds a file that was on its way as they signed in", async () => {
    using desk = new Desk(token());
    await open(desk);
    const uploading = desk.run("uploadScanOnHeldPaper", [new File(["a"], "a.png")]);
    await annSignsIn(desk);
    await desk.settle();
    await uploading;
    expect(desk.form.scan).not.toBeNull();
    expect(desk.kept()).toHaveLength(1);
    using later = desk.reopened(ann());
    await open(later);
    expect(later.form.scan).toBe(desk.form.scan);
  });
});

/** The bodies of the drafts kept, whoever's they are, in the order of the alphabet. */
const bodiesOf = (desk: Desk) => desk.drafts().sort();
const offerOf = (desk: Desk) => {
  const pending = desk.state.heldPaperFormDraft?.pending as
    | { form: { title: string; body: string } }
    | null
    | undefined;
  return pending ? { title: pending.form.title, body: pending.form.body } : null;
};
const older = { title: "older title", body: "older body" };

describe.each(forms)("an older draft that the person has of %s", (_, open) => {
  const withOlder = async (body = "older body") => {
    const first = new Desk(ann());
    await open(first);
    void first.run("setTitleOnHeldPaper", "older title");
    if (body) first.type(body);
    await sessionEnds(first);
    return first.reopened("");
  };
  /** The form as she finds it once she signed in over what she typed as a visitor. */
  const typedOver = async (body = "of a visitor") => {
    const desk = await withOlder();
    await open(desk);
    desk.type(body);
    await annSignsIn(desk);
    return desk;
  };

  test("is on offer beside what is on screen, and both are there after each reload", async () => {
    using desk = await typedOver();
    const { title } = desk.form;
    expect(desk.form.body).toBe("of a visitor");
    expect(offerOf(desk)).toEqual(older);
    expect(bodiesOf(desk)).toEqual(["of a visitor", "older body"]);
    let page = desk;
    for (let times = 0; times < 2; times++) {
      page = page.reopened(ann());
      await open(page);
      expect(page.form).toMatchObject({ title, body: "of a visitor" });
      expect(offerOf(page)).toEqual(older);
    }
    page[Symbol.dispose]();
  });

  test("is still there with what they typed on beside it", async () => {
    using desk = await typedOver();
    desk.type("of ann");
    expect(bodiesOf(desk)).toEqual(["of ann", "older body"]);
    using later = desk.reopened(ann());
    await open(later);
    expect(later.form.body).toBe("of ann");
    expect(offerOf(later)).toEqual(older);
    later.type("of ann, and more");
    expect(bodiesOf(later)).toEqual(["of ann, and more", "older body"]);
  });

  test.each([
    ["at once", async () => undefined],
    [
      "on a later page",
      async (desk: Desk) => {
        const later = desk.reopened(ann());
        await open(later);
        return later;
      },
    ],
  ])("is on offer at the next opening where they save what is on screen %s", async (_, next) => {
    using desk = await typedOver();
    using page = (await next(desk)) ?? desk;
    await page.saved();
    expect(page.kept()).toEqual([["ann", "older body"]]);
    await open(page);
    expect(page.form.body).toBe("");
    expect(offerOf(page)).toEqual(older);
    using later = page.reopened(ann());
    await open(later);
    expect(offerOf(later)).toEqual(older);
  });

  test("is on offer at the next opening where they reset the form", async () => {
    using desk = await typedOver();
    void desk.run("resetHeldPaper");
    expect(desk.kept()).toEqual([["ann", "older body"]]);
    await open(desk);
    expect(offerOf(desk)).toEqual(older);
  });

  test("outlives a save that was under way as they signed in", async () => {
    using desk = await withOlder();
    await open(desk);
    desk.type("of a visitor");
    const saving = desk.run("submitHeldPaper");
    await annSignsIn(desk);
    await desk.settle();
    await saving;
    expect(desk.kept()).toEqual([["ann", "older body"]]);
  });

  test("brings back what they typed then, and nothing over what is typed now", async () => {
    using desk = await withOlder("");
    await open(desk);
    desk.type("of a visitor");
    await annSignsIn(desk);
    await desk.run("restoreHeldPaperFormDraft");
    expect(desk.form).toMatchObject({ title: "older title", body: "of a visitor" });
    expect(desk.kept()).toEqual([["ann", "of a visitor"]]);
  });

  test("is not on offer where it is of another record", async () => {
    using desk = await withOlder();
    for (const [key, raw] of desk.stored().filter(([key]) => key.startsWith("akan.draft.heldforms."))) {
      const record = JSON.parse(raw) as { form: object };
      window.localStorage.setItem(key, JSON.stringify({ ...record, form: { ...record.form, id: OTHER } }));
    }
    await open(desk);
    desk.type("of a visitor");
    await annSignsIn(desk);
    expect(desk.state.heldPaperFormDraft?.pending).toBeNull();
  });

  test.each([false, true])(
    "comes back where they ask for it, and is one draft then; on a later page: %s",
    async (isLater) => {
      using first = await typedOver();
      using desk = isLater ? first.reopened(ann()) : first;
      if (isLater) await open(desk);
      await desk.run("restoreHeldPaperFormDraft");
      expect(desk.form).toMatchObject(older);
      expect(desk.kept()).toEqual([["ann", "older body"]]);
      using later = desk.reopened(ann());
      await open(later);
      expect(later.form).toMatchObject(older);
      expect(offerOf(later)).toBeNull();
    },
  );

  test.each([false, true])(
    "goes where they discard it, and what is on screen is kept; on a later page: %s",
    async (isLater) => {
      using first = await typedOver();
      using desk = isLater ? first.reopened(ann()) : first;
      if (isLater) await open(desk);
      const { title } = desk.form;
      await desk.run("discardHeldPaperFormDraft");
      expect(desk.form).toMatchObject({ title, body: "of a visitor" });
      expect(desk.kept()).toEqual([["ann", "of a visitor"]]);
      using later = desk.reopened(ann());
      await open(later);
      expect(later.form).toMatchObject({ title, body: "of a visitor" });
      expect(offerOf(later)).toBeNull();
    },
  );

  test("is left as it is by a form that nobody typed into", async () => {
    using desk = await withOlder();
    await open(desk);
    const before = desk.stored().filter(([key]) => key.startsWith("akan.draft.heldforms."));
    await annSignsIn(desk);
    await annSignsIn(desk);
    expect(desk.form.body).toBe("");
    expect(offerOf(desk)).toEqual(older);
    expect(desk.stored().filter(([key]) => key.startsWith("akan.draft.heldforms."))).toEqual(before);
    using later = desk.reopened(ann());
    await open(later);
    expect(later.form).toMatchObject(older);
  });

  test.each([
    ["type", ["of ann", "older body"], (desk) => void desk.type("of ann")],
    ["type and take it back at once", ["older body"], (desk) => void [desk.type("of ann"), desk.type("")]],
    ["reset the form", ["older body"], (desk) => void desk.run("resetHeldPaper")],
    ["save the form as it is", ["older body"], (desk) => desk.saved()],
    ["discard it", [], (desk) => void desk.run("discardHeldPaperFormDraft")],
  ] satisfies [string, string[], Move][])(
    "waits where they signed in over an untouched form and then %s",
    async (_, kept, then) => {
      using desk = await withOlder();
      await open(desk);
      await annSignsIn(desk);
      await then(desk);
      expect(bodiesOf(desk)).toEqual(kept);
    },
  );

  test("is not on offer where the form holds all of it", async () => {
    using desk = await withOlder();
    await open(desk);
    void desk.run("setTitleOnHeldPaper", "older title");
    desk.type("older body");
    await annSignsIn(desk);
    expect(desk.state.heldPaperFormDraft?.pending).toBeNull();
    expect(desk.kept()).toEqual([["ann", "older body"]]);
  });

  test("has gone once what is on screen says the same", async () => {
    using desk = await typedOver();
    void desk.run("setTitleOnHeldPaper", "older title");
    desk.type("older body");
    using later = desk.reopened(ann());
    await open(later);
    expect(later.form).toMatchObject(older);
    expect(offerOf(later)).toBeNull();
    expect(later.kept()).toEqual([["ann", "older body"]]);
  });

  test("waits with a second one, and they are on offer one after the other", async () => {
    using first = await typedOver("second body");
    //? Of two drafts of one millisecond, neither is the newer.
    await Bun.sleep(5);
    first.type("second body, later");
    first.type("second body");
    await sessionEnds(first);
    using desk = first.reopened("");
    await open(desk);
    desk.type("third body");
    await annSignsIn(desk);
    expect(bodiesOf(desk)).toEqual(["older body", "second body", "third body"]);
    const offers: unknown[] = [];
    for (let times = 0; times < 2; times++) {
      await open(desk);
      expect(desk.form.body).toBe("third body");
      offers.push(offerOf(desk)?.body);
      await desk.run("discardHeldPaperFormDraft");
    }
    expect(offers).toEqual(["second body", "older body"]);
    expect(desk.kept()).toEqual([["ann", "third body"]]);
  });

  test("goes with their other drafts as they sign out", async () => {
    using desk = await typedOver();
    await signsOut(desk);
    await open(desk);
    expect(offerOf(desk)).toBeNull();
    expect(desk.kept()).toEqual([]);
  });
});

describe("a visitor's draft in an app that holds the token itself", () => {
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  });
  afterAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  });

  test.each(forms)("is theirs who signed in, and goes as they sign out: %s", async (_, open) => {
    using desk = new Desk("");
    await open(desk);
    desk.type("of a visitor");
    setAuth({ jwt: ann() });
    desk.type("of ann");
    expect(desk.kept()).toEqual([["ann", "of ann"]]);
    resetAuth();
    await open(desk);
    expect(desk.form.body).toBe("");
    expect(desk.kept()).toEqual([]);
  });
});

describe("a draft beside the account", () => {
  test("of a visitor who chose nothing of it yet is theirs who signed in, still on offer", async () => {
    using first = new Desk("");
    first.storedAt = "2026-12-30";
    await openStored(first);
    first.type("of a visitor");
    using desk = first.reopened("");
    await openStored(desk);
    expect(desk.state.heldPaperFormDraft?.pending).not.toBeNull();
    await annSignsIn(desk);
    expect(desk.kept()).toEqual([["ann", "of a visitor"]]);
    await desk.run("restoreHeldPaperFormDraft");
    expect(desk.form.body).toBe("of a visitor");
  });

  test.each([
    ["and the form stays open", () => undefined],
    ["and they open another form meanwhile", (desk: Desk) => desk.run("newHeldPaper")],
  ])("of a visitor who chose nothing of it yet has gone with a save under way, %s", async (_, meanwhile) => {
    using first = new Desk("");
    first.storedAt = "2026-12-30";
    await openStored(first);
    first.type("of a visitor");
    using desk = first.reopened("");
    await openStored(desk);
    void desk.run("setTitleOnHeldPaper", "typed since");
    const saving = desk.run("submitHeldPaper");
    //? A record is known again by the millisecond it was saved in.
    await Bun.sleep(5);
    await annSignsIn(desk);
    void meanwhile(desk);
    await desk.settle();
    await saving;
    expect(desk.kept()).toEqual([]);
  });

  test.each([
    ["restores it", "restoreHeldPaperFormDraft", "of a visitor"],
    ["discards it", "discardHeldPaperFormDraft", ""],
    ["reloads before choosing", "", ""],
    ["saves beside it", "submitHeldPaper", ""],
  ])("of a visitor, still on offer, comes before an older one of who signed in, who %s", async (_, choice, body) => {
    using before = new Desk(ann());
    before.storedAt = "2026-12-30";
    await openStored(before);
    before.type("older body");
    await sessionEnds(before);
    using first = before.reopened("");
    first.storedAt = "2026-12-30";
    await openStored(first);
    first.type("of a visitor");
    using desk = first.reopened("");
    await openStored(desk);
    await annSignsIn(desk);
    expect(offerOf(desk)?.body).toBe("of a visitor");
    expect(bodiesOf(desk)).toEqual(["of a visitor", "older body"]);
    const chosen = choice && desk.run(choice);
    await desk.settle();
    await chosen;
    if (choice !== "submitHeldPaper") expect(desk.form.body).toBe(body);
    using later = desk.reopened(ann());
    await openStored(later);
    expect(offerOf(later)?.body).toBe(choice ? "older body" : "of a visitor");
    expect(bodiesOf(later)).toContain("older body");
  });

  test("of a visitor is theirs who signed in with a token that names nobody by a usual claim", async () => {
    const mina = () => tokenWith({ email: "mina@example.com" });
    using desk = new Desk("");
    await openNew(desk);
    desk.type("of a visitor");
    await signsIn(mina)(desk);
    desk.type("of mina");
    using later = desk.reopened(mina());
    await openNew(later);
    expect(later.form.body).toBe("of mina");
    await signsOut(later);
    using next = later.reopened("");
    await openNew(next);
    expect(next.form.body).toBe("");
  });

  test("of a person stays under their key where a token follows that names nobody", async () => {
    using desk = new Desk(ann());
    await openNew(desk);
    desk.type("of ann");
    await sessionEnds(desk);
    await signsIn(() => tokenWith({ role: "guest" }))(desk);
    desk.type("of ann, and more");
    expect(desk.kept()).toEqual([["ann", "of ann, and more"]]);
  });

  test("of a person does not go on with the next one where it brought another form back than was opened", async () => {
    using desk = new Desk(ann());
    await openStored(desk);
    desk.set({ heldPaperForm: new Paper({} as never) });
    desk.type("of ann");
    await openStored(desk);
    expect(desk.form).toMatchObject({ id: null, body: "of ann" });
    await bobSignsIn(desk);
    expect(desk.kept()).not.toContainEqual(["bob", "of ann"]);
  });

  test("of a visitor whose page closed before a sign-in by page load stays the visitors'", async () => {
    using first = new Desk("");
    await openNew(first);
    first.type("of a visitor");
    using desk = first.reopened(ann());
    await openNew(desk);
    expect(desk.form.body).toBe("");
    expect(desk.kept()).toEqual([["visitors", "of a visitor"]]);
  });

  test("of a visitor comes along from a form they left for the page they sign in on", async () => {
    using desk = new Desk("");
    await openNew(desk);
    desk.type("of a visitor");
    desk.set({ heldPaperModal: null });
    await annSignsIn(desk);
    await openNew(desk);
    expect(desk.form.body).toBe("of a visitor");
  });

  test("of a person stays theirs as another claim of their token moves", async () => {
    using desk = new Desk(tokenWith({ sub: "ann" }));
    await openNew(desk);
    desk.type("of ann");
    await signsIn(() => tokenWith({ sub: "ann", role: "editor" }))(desk);
    desk.type("of ann, and more");
    desk.kept();
    void desk.run("newHeldPaper");
    await openNew(desk);
    expect(desk.form.body).toBe("of ann, and more");
  });

  test.each([
    ["typed into", "of a visitor"],
    ["untouched", ""],
  ])(
    "of a person moves with the older one on offer as another claim of their token does, over a form %s",
    async (_, body) => {
      using first = new Desk(tokenWith({ sub: "ann" }));
      await openNew(first);
      first.type("older body");
      await sessionEnds(first);
      using desk = first.reopened("");
      await openNew(desk);
      if (body) desk.type(body);
      await signsIn(() => tokenWith({ sub: "ann" }))(desk);
      await signsIn(() => tokenWith({ sub: "ann", role: "editor" }))(desk);
      using later = desk.reopened(tokenWith({ sub: "ann", role: "editor" }));
      await openNew(later);
      expect([later.form.body, offerOf(later)?.body]).toEqual([body, "older body"]);
      await later.run("discardHeldPaperFormDraft");
      expect(bodiesOf(later)).toEqual(body ? [body] : []);
    },
  );

  test.each(visitors.flatMap(([who, token]) => [false, true].map((isReloaded) => [who, isReloaded, token] as const)))(
    "of a visitor %s outlives a sign-in that signs out first, on a page opened again: %s",
    async (_, isReloaded, token) => {
      using before = new Desk(ann());
      await openNew(before);
      before.type("older body");
      await sessionEnds(before);
      using first = before.reopened(token());
      await openNew(first);
      first.type("of a visitor");
      first.kept();
      using desk = isReloaded ? first.reopened(token()) : first;
      if (isReloaded) await openNew(desk);
      resetAuth();
      await annSignsIn(desk);
      expect(desk.form.body).toBe("of a visitor");
      expect(desk.kept()).toEqual([["ann", "of a visitor"]]);
    },
  );

  test("of a visitor is nobody else's as a further person takes over", async () => {
    using desk = new Desk("");
    await openNew(desk);
    desk.type("of a visitor");
    await annSignsIn(desk);
    await bobSignsIn(desk);
    await openNew(desk);
    expect(desk.form.body).toBe("");
    expect(desk.kept()).toEqual([]);
  });

  test("of a visitor whose form gave way to another record's before the sign-in stays the visitors'", async () => {
    using desk = new Desk("");
    await openStored(desk);
    desk.type("of a visitor");
    desk.kept();
    await desk.edit(OTHER, { draftScope: `id:${OTHER}` });
    await annSignsIn(desk);
    expect(desk.kept()).toEqual([["visitors", "of a visitor"]]);
  });
});
