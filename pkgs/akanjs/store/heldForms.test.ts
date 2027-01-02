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
  type PaperForm,
  sessionEnds,
  signsIn,
  signsOut,
  STORED,
  tokenOf,
  tokenWith,
} from "./heldForms.fixture";

const { DraftStore } = await import("./draftStore");

const leaves: [string, Move][] = [
  ["somebody else signs in", bobSignsIn],
  ["somebody else signs in, in another tab", inAnotherTab(() => tokenOf("bob"))],
  ["the person signs out", signsOut],
  ["the person signs out in another tab", inAnotherTab(() => "")],
  [
    "somebody else signs in after the session ended by itself",
    async (desk) => {
      await sessionEnds(desk);
      await bobSignsIn(desk);
    },
  ],
];
const stays: [string, Move][] = [
  ["the session is renewed", signsIn(() => tokenOf("ann"))],
  ["the person gains a role", signsIn(() => tokenOf("ann", { self: { id: "ann", roles: ["editor"] } }))],
  ["an admin signs in beside them", signsIn(() => tokenOf("ann", { me: { id: "admin" } }))],
  ["the session ends by itself", sessionEnds],
  [
    "the person comes back after the session ended by itself",
    async (desk) => {
      await sessionEnds(desk);
      await signsIn(() => tokenOf("ann", { sid: "next" }))(desk);
    },
  ],
];

const blank = { id: null, title: "", body: "", scan: null };
const stored = { ...blank, id: STORED, title: "stored" };
const record = () => new Paper({ id: STORED, title: "stored" } as never);
const ways: [string, (desk: Desk) => unknown, typeof stored | typeof blank][] = [
  ["a new form", (desk) => desk.run("newHeldPaper", { title: "given" }), { ...blank, title: "given" }],
  ["a new form with a draft", (desk) => desk.run("newHeldPaper", {}, { draftScope: "new:paper" }), blank],
  ["the form of a record", (desk) => desk.edit(), stored],
  ["fields nobody opened a form for", () => undefined, blank],
  [
    "a record the app put into the form",
    (desk) => {
      desk.set({ heldPaperForm: record() });
    },
    stored,
  ],
];

beforeAll(() => {
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  resetEnvCache();
});
afterAll(() => {
  delete process.env.AKAN_PUBLIC_RENDER_ENV;
  resetEnvCache();
});

describe.each(ways)("what was typed into %s", (_, open, asOpened) => {
  test.each(leaves)("goes as %s, and the form is as it was before", async (_, move) => {
    using desk = new Desk(tokenOf("ann"));
    await open(desk);
    desk.type("of ann");
    void desk.run("setTitleOnHeldPaper", "hers");
    expect(desk.form).toMatchObject({ title: "hers", body: "of ann" });
    await move(desk);
    expect(desk.form).toEqual(asOpened);
    expect(desk.state.heldPaperFormDraft).toBeNull();
    expect(desk.isChanged).toBe(false);
    desk.type("of whoever is there");
    await bobSignsIn(desk);
    await bobSignsIn(desk);
    expect(desk.form).toEqual({ ...asOpened, body: "of whoever is there" });
    const [sent] = await desk.saved();
    expect(sent?.key).toBe(asOpened.id ? "update" : "create");
    expect(sent?.as).toBe(desk.person());
    expect(JSON.stringify(sent?.args)).not.toMatch(/of ann|hers/);
  });

  test.each(stays)("stays as %s", async (_, move) => {
    using desk = new Desk(tokenOf("ann"));
    await open(desk);
    desk.type("of ann");
    await move(desk);
    expect(desk.form.body).toBe("of ann");
  });

  test.each([
    ["has no token", () => ""],
    ["has one that names nobody", () => tokenWith({ role: "guest" })],
  ])("stays as a visitor who %s signs in, and is that person's from then on", async (_, token) => {
    using desk = new Desk(token());
    await open(desk);
    desk.type("of a visitor");
    await signsIn(() => tokenOf("ann"))(desk);
    expect(desk.form.body).toBe("of a visitor");
    await bobSignsIn(desk);
    expect(desk.form).toEqual(asOpened);
  });

  test("stays as a visitor signs in on a page where the session of another had ended by itself", async () => {
    using desk = new Desk(tokenOf("ann"));
    await sessionEnds(desk);
    await open(desk);
    desk.type("of bob");
    await bobSignsIn(desk);
    expect(desk.form.body).toBe("of bob");
  });
});

describe("what was typed", () => {
  test("by an updater function goes as well", async () => {
    using desk = new Desk(tokenOf("ann"));
    desk.set(({ heldPaperForm }) => {
      heldPaperForm.body = "of ann";
    });
    expect(desk.form.body).toBe("of ann");
    await bobSignsIn(desk);
    expect(desk.form).toEqual(blank);
  });

  test("by the next one into a form they opened stays, whatever the one before typed without opening it", async () => {
    using desk = new Desk(tokenOf("ann"));
    desk.type("of ann");
    await sessionEnds(desk);
    void desk.run("newHeldPaper");
    desk.type("of bob");
    await bobSignsIn(desk);
    expect(desk.form.body).toBe("of bob");
  });

  test("before a save is not what a visitor types after it", async () => {
    using desk = new Desk(tokenOf("ann"));
    desk.type("of ann");
    await desk.saved();
    await sessionEnds(desk);
    desk.type("of bob");
    await bobSignsIn(desk);
    expect(desk.form.body).toBe("of bob");
  });

  test("by a visitor stays in a new form the app set where somebody had a record", async () => {
    using desk = new Desk(tokenOf("ann"));
    desk.set({ heldPaperForm: record() });
    await sessionEnds(desk);
    desk.set({ heldPaperForm: new Paper({} as never) });
    desk.type("of bob");
    await bobSignsIn(desk);
    expect(desk.form.body).toBe("of bob");
  });

  test("into another record that the app put into an open form goes, and nothing counts as unsaved", async () => {
    using desk = new Desk(tokenOf("ann"));
    await desk.edit();
    desk.set({ heldPaperForm: new Paper({ id: OTHER, title: "another" } as never) });
    desk.type("of ann");
    await bobSignsIn(desk);
    expect(desk.form).toEqual({ ...blank, id: OTHER, title: "another" });
    expect(desk.isChanged).toBe(false);
  });

  test("into another record that the app put into a form with a draft goes, also once the draft was discarded", async () => {
    using desk = new Desk(tokenOf("ann"));
    await desk.edit(STORED, { draftScope: `id:${STORED}` });
    desk.set({ heldPaperForm: new Paper({ id: OTHER, title: "another" } as never) });
    desk.type("of ann");
    await desk.run("discardHeldPaperFormDraft");
    expect(desk.form.body).toBe("of ann");
    await bobSignsIn(desk);
    expect(desk.form).toEqual({ ...blank, id: OTHER, title: "another" });
  });

  test("may go by the app itself, which leaves the slot with no form for a while", async () => {
    using desk = new Desk(tokenOf("ann"));
    desk.type("of ann");
    desk.set({ heldPaperForm: null });
    await bobSignsIn(desk);
    expect(desk.state.heldPaperForm).toBeNull();
    desk.set({ heldPaperForm: new Paper({} as never) });
    desk.type("of bob");
    await bobSignsIn(desk);
    expect(desk.form.body).toBe("of bob");
  });

  test("into another record does not bring that one back into the form a page has filled since", async () => {
    using desk = new Desk(tokenOf("ann"));
    await desk.edit();
    desk.type("of ann");
    desk.set({ heldPaperForm: new Paper({ id: OTHER, title: "of the page" } as never), heldPaperFormDraft: null });
    await bobSignsIn(desk);
    expect(desk.form).toEqual({ ...blank, id: OTHER, title: "of the page" });
  });
});

describe("what is under way for a form as the page passes to another person", () => {
  test.each([
    ["a new form", (desk: Desk) => desk.run("newHeldPaper"), blank],
    ["the form of a record", (desk: Desk) => desk.edit(), stored],
    ["fields nobody opened a form for", () => undefined, blank],
  ] as const)("a save of %s lands without touching what the next one types", async (_, open, asOpened) => {
    using desk = new Desk(tokenOf("ann"));
    await open(desk);
    desk.type("of ann");
    const { heldPaperModal } = desk.state;
    const saving = desk.run("submitHeldPaper");
    await bobSignsIn(desk);
    desk.type("of bob");
    await desk.settle();
    await saving;
    expect(desk.form).toEqual({ ...asOpened, body: "of bob" });
    expect(desk.state.heldPaperModal).toBe(heldPaperModal);
    const [sent] = await desk.saved();
    expect(sent).toMatchObject({ key: asOpened.id ? "update" : "create", as: "bob" });
  });

  test("a save that fails once its person signed out keeps no draft of it", async () => {
    using desk = new Desk(tokenOf("ann"));
    void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
    desk.type("of ann");
    const saving = desk.run("submitHeldPaper").catch(() => undefined);
    await signsOut(desk);
    await DraftStore.reconcileIdentity();
    await desk.settle("refuse");
    await saving;
    expect(desk.drafts()).toEqual([]);
  });

  test.each([
    ["a new form", (desk: Desk) => desk.run("newHeldPaper")],
    ["the form of a record", (desk: Desk) => desk.edit()],
    ["fields nobody opened a form for", () => undefined],
  ] as const)("a file on its way into %s does not land in it", async (_, open) => {
    using desk = new Desk(tokenOf("ann"));
    await open(desk);
    const uploading = desk.run("uploadScanOnHeldPaper", [new File(["a"], "a.png")]);
    expect(desk.state.heldPaperFormUploading).not.toEqual({});
    await bobSignsIn(desk);
    expect(desk.state.heldPaperFormUploading).toEqual({});
    await desk.settle();
    await uploading;
    expect(desk.form.scan).toBeNull();
  });

  test("the record that the next one asked for lands in the form of the one before", async () => {
    using desk = new Desk(tokenOf("ann"));
    await desk.edit();
    desk.type("of ann");
    const { moves } = desk;
    //? Another tab's cookies are in the jar some time before this tab hears of them.
    desk.page.renewInAnotherTab(tokenOf("bob"));
    const opening = desk.run("editHeldPaper", OTHER);
    await until(() => desk.moves > moves, 5_000, 1);
    expect(desk.form.body).toBe("");
    await desk.settle();
    await opening;
    expect(desk.form).toEqual({ ...stored, id: OTHER });
    expect(desk.state.heldPaperModal).toBe("edit");
  });

  test("a record that the former one asked for closes the form it was to open", async () => {
    using desk = new Desk(tokenOf("ann"));
    await desk.edit();
    desk.type("of ann");
    const opening = desk.run("editHeldPaper", OTHER);
    await bobSignsIn(desk);
    await desk.settle();
    await opening;
    expect(desk.form).toEqual(stored);
    expect(desk.state).toMatchObject({ heldPaperModal: null, heldPaperFormLoading: false });
  });

  test("a record that the former one went to look at is not left open with nothing in it", async () => {
    using desk = new Desk(tokenOf("ann"));
    void desk.run("newHeldPaper");
    desk.type("of ann");
    const viewing = desk.run("viewHeldPaper", OTHER);
    await bobSignsIn(desk);
    await desk.settle();
    await viewing;
    expect(desk.state).toMatchObject({ heldPaperModal: null, heldPaper: null, heldPaperLoading: false });
  });
});

describe("a draft of a form that passes to another person", () => {
  const offered = async (desk: Desk) => {
    await desk.edit(STORED, { draftScope: `id:${STORED}` });
    desk.type("of ann");
    desk.drafts();
    desk.set({ heldPaperModal: null });
    const key = DraftStore.keyOf("heldPaper", `id:${STORED}`);
    const kept = JSON.parse(window.localStorage.getItem(key) ?? "") as object;
    window.localStorage.setItem(key, JSON.stringify({ ...kept, baseUpdatedAt: "2026-01-01T00:00:00.000Z" }));
    await desk.edit(STORED, { draftScope: `id:${STORED}` });
    expect(desk.state.heldPaperFormDraft?.pending).not.toBeNull();
  };

  test.each(leaves)("is no longer on offer as %s", async (_, move) => {
    using desk = new Desk(tokenOf("ann"));
    await offered(desk);
    await move(desk);
    await desk.run("restoreHeldPaperFormDraft");
    expect(desk.form).toEqual(stored);
    expect(desk.state.heldPaperFormDraft).toBeNull();
  });

  test("is not offered by a form that was still looking for one", async () => {
    using desk = new Desk(tokenOf("ann"));
    void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
    desk.type("of ann");
    desk.drafts();
    void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
    await bobSignsIn(desk);
    await desk.settle();
    expect(desk.form).toEqual(blank);
    expect(desk.state.heldPaperFormDraft).toBeNull();
  });

  test.each([
    ["the page empties the form", undefined],
    [
      "the app's own listener does, before the store's",
      (desk: Desk) => {
        desk.set({ heldPaperForm: new Paper({} as never) });
      },
    ],
  ])("does not wait for the next visitor where somebody went on with one's words and %s", async (_, onAuth) => {
    using desk = new Desk("", onAuth);
    void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
    desk.type("of a visitor");
    await signsIn(() => tokenOf("ann"))(desk);
    desk.type("of ann");
    expect(desk.drafts()).toEqual(["of ann"]);
    desk.isOpen = true;
    await signsOut(desk);
    void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
    await desk.settle();
    expect(desk.form).toEqual(blank);
  });

  test("waits on the device for a person whose session ended by itself, while nobody else signs in", async () => {
    using desk = new Desk(tokenOf("ann"));
    void desk.run("newHeldPaper", {}, { draftScope: "new:paper" });
    desk.type("of ann");
    await sessionEnds(desk);
    expect(desk.drafts()).toEqual(["of ann"]);
  });
});

describe("an app that acts on `akan:auth` itself", () => {
  const bobsForm = { title: "for bob" };
  const opens = [
    ["the form of a record", (desk: Desk) => desk.edit()],
    ["the form of a record with a draft", (desk: Desk) => desk.edit(STORED, { draftScope: `id:${STORED}` })],
    ["a new form", (desk: Desk) => desk.run("newHeldPaper", { title: "hers" })],
    ["a new form with a draft", (desk: Desk) => desk.run("newHeldPaper", {}, { draftScope: "new:paper" })],
    ["fields nobody opened a form for", () => undefined],
  ] as const;
  const acts: [string, (desk: Desk) => void, object][] = [
    ["resets the form", (desk) => desk.run("resetHeldPaper"), { ...blank }],
    [
      "sets the form blank",
      (desk) => {
        desk.set({ heldPaperForm: new Paper({} as never) });
      },
      { ...blank },
    ],
    ["opens a form for the next one", (desk) => desk.run("newHeldPaper", bobsForm), { ...blank, ...bobsForm }],
    [
      "sets a form for the next one",
      (desk) => {
        desk.set({ heldPaperForm: new Paper({ id: OTHER, ...bobsForm } as never) });
      },
      { ...blank, ...bobsForm, id: OTHER },
    ],
    [
      "sets the same record for the next one",
      (desk) => {
        desk.set({ heldPaperForm: new Paper({ id: STORED, ...bobsForm } as never) });
      },
      { ...blank, ...bobsForm, id: STORED },
    ],
    [
      "sets a new form for the next one",
      (desk) => {
        desk.set({ heldPaperForm: new Paper(bobsForm as never) });
      },
      { ...blank, ...bobsForm },
    ],
  ];
  const cases = opens.flatMap(([form, open]) =>
    acts.map(([what, act, expected]) => [form, what, open, act, expected] as const),
  );
  const once = (act: (desk: Desk) => void) => (desk: Desk) => {
    if (desk.person() !== "bob" || desk.state.greeting) return;
    desk.set({ greeting: "acted" });
    act(desk);
  };
  for (const isFirst of [true, false])
    test.each(cases)(
      `keeps what it makes of %s where it %s, its listener ${isFirst ? "before" : "after"} the store's`,
      async (_, __, open, act, expected) => {
        using desk = new Desk(tokenOf("ann"), isFirst ? once(act) : undefined);
        desk.isOpen = true;
        await open(desk);
        desk.type("of ann");
        const annsKey = desk.state.heldPaperFormDraft?.key ?? "none";
        if (!isFirst)
          window.addEventListener("akan:auth", () => {
            once(act)(desk);
          });
        await bobSignsIn(desk);
        await Bun.sleep(0);
        expect(desk.form).toMatchObject(expected);
        desk.type("of bob");
        await signsIn(() => tokenOf("bob"))(desk);
        expect(desk.form).toMatchObject({ ...expected, body: "of bob" });
        desk.drafts();
        expect(window.localStorage.getItem(annsKey) ?? "").not.toContain("of bob");
        await signsOut(desk);
        expect(desk.form.body).toBe("");
      },
    );
});

describe("a visitor whose token has an id of its own", () => {
  const visitor = () => tokenWith({ sub: "visitor-1" });
  const ann = () => tokenWith({ sub: "ann" });
  const carries: [string, (desk: Desk) => Promise<void>][] = [
    ["`set`", (desk) => desk.run("signIn", ann(), desk.page, (heldPaperForm: PaperForm) => ({ heldPaperForm }))],
    [
      "the form's setters",
      async (desk) => {
        const { body } = desk.state.heldPaperForm;
        await desk.run("signIn", ann(), desk.page, () => ({}));
        desk.type(body);
      },
    ],
  ];

  test("counts as a person: what they typed goes as they sign in", async () => {
    using desk = new Desk(visitor());
    void desk.run("newHeldPaper", { title: "given" });
    desk.type("of the visitor");
    await signsIn(ann)(desk);
    expect(desk.form).toEqual({ ...blank, title: "given" });
  });

  describe.each(carries)("whose words the app's sign-in action puts back with %s", (_, signIn) => {
    test.each([
      ["a new form", (desk: Desk) => desk.run("newHeldPaper", { title: "given" }), null],
      ["the form of a record", (desk: Desk) => desk.edit(), STORED],
      ["fields nobody opened a form for", () => undefined, null],
    ] as const)("keeps them in %s, and the save is the new person's", async (_, open, id) => {
      using desk = new Desk(visitor());
      await open(desk);
      desk.type("of the visitor");
      await signIn(desk);
      expect(desk.form).toMatchObject({ id, body: "of the visitor" });
      await Bun.sleep(5);
      await signsIn(ann)(desk);
      expect(desk.form).toMatchObject({ id, body: "of the visitor" });
      const [sent, ...more] = await desk.saved();
      expect(more).toEqual([]);
      expect(sent).toMatchObject({ key: id ? "update" : "create", as: "ann" });
      expect(JSON.stringify(sent?.args)).toContain("of the visitor");
    });
  });
});
