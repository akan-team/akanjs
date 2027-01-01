import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { until } from "../test/until";
import { planFields } from "../ui/Model/formPlan.fixture";
import { blank, type Fields } from "../ui/Model/formPlanModel.fixture";
import { firstFieldsOf, fullOf, heldOf, newValueOf, visitConstant } from "../ui/Model/formPlanRecords.fixture";
import { bobSignsIn, Desk, OTHER, sessionEnds, signsIn, signsOut, STORED, tokenOf } from "./heldForms.fixture";
import { store } from "./store";
import { stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

beforeAll(() => {
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  resetEnvCache();
});
afterAll(() => {
  delete process.env.AKAN_PUBLIC_RENDER_ENV;
  resetEnvCache();
});

const savedAt = "2027-01-01T00:00:00.000Z";
const laterAt = "2027-01-01T00:00:09.000Z";
const open = (desk: Desk, draftScope: string | undefined = `id:${STORED}`) => desk.edit(STORED, { draftScope });
const recordsOf = (desk: Desk) =>
  desk
    .stored()
    .filter(([key]) => key.startsWith("akan.draft.heldforms."))
    .map(([key, raw]) => {
      const { changed, baseUpdatedAt, form } = JSON.parse(raw) as {
        changed: string[];
        baseUpdatedAt: string;
        form: { title: string; body: string };
      };
      const values = Object.fromEntries(changed.map((field) => [field, form[field as "title"]]));
      return { key, values, baseUpdatedAt };
    });
const keptIn = (desk: Desk) => {
  desk.kept();
  return recordsOf(desk).map(({ values, baseUpdatedAt }) => ({ values, baseUpdatedAt }));
};
/** A form whose title is typed and sent, which the server has not answered yet. */
const pressed = async (jwt = "", draftScope?: string) => {
  const desk = new Desk(jwt);
  await open(desk, draftScope);
  void desk.run("setTitleOnHeldPaper", "sent");
  const saving = desk.run("submitHeldPaper").catch(() => undefined);
  await Bun.sleep(0);
  desk.storedAt = savedAt;
  desk.storedTitle = "sent";
  const answered = async (how: "answer" | "refuse" = "answer") => {
    await desk.settle(how);
    await saving;
  };
  return { desk, answered };
};

describe("what is typed into the form of a record while it is saved", () => {
  test("is there when the form is opened again, as a draft of the record that was saved", async () => {
    const { desk, answered } = await pressed();
    using first = desk;
    first.type("typed since");
    await answered();
    expect(first.form).toMatchObject({ id: null, title: "", body: "" });
    expect(first.state.heldPaperFormDraft).toBeNull();
    expect(keptIn(first)).toEqual([{ values: { body: "typed since" }, baseUpdatedAt: savedAt }]);
    using later = first.reopened("");
    later.storedAt = savedAt;
    later.storedTitle = "sent";
    await open(later);
    expect(later.form).toMatchObject({ title: "sent", body: "typed since" });
    expect(later.state.heldPaperFormDraft).toMatchObject({ pending: null, appliedAt: expect.any(Date) });
    const [sent] = await later.saved();
    expect(sent?.args[2]).toEqual(["body"]);
    expect(later.kept()).toEqual([]);
  });

  test("is on offer over what others have saved since", async () => {
    const { desk, answered } = await pressed();
    using first = desk;
    first.type("typed since");
    await answered();
    first.storedAt = laterAt;
    first.storedTitle = "of others";
    await open(first);
    expect(first.form).toMatchObject({ title: "of others", body: "" });
    await first.run("restoreHeldPaperFormDraft");
    expect(first.form).toMatchObject({ title: "of others", body: "typed since" });
  });

  test.each([
    ["the form stayed open", (_: Desk) => undefined],
    ["another form was opened", (desk: Desk) => void desk.run("editHeldPaper", OTHER, { draftScope: "id:b" })],
  ])("is on offer over what others saved in the same field before that save, where %s", async (_, leave) => {
    using page = new Desk("");
    await open(page);
    page.type("sent");
    const saving = page.run("submitHeldPaper");
    await Bun.sleep(0);
    void page.run("setTitleOnHeldPaper", "typed since");
    leave(page);
    [page.storedAt, page.storedTitle] = [savedAt, "of others"];
    //? This server answers with all that it is sent, and the real one only with the fields that are named.
    for (const call of page.calls) if (call.key === "update") (call.args[1] as { title: string }).title = "of others";
    await page.settle();
    await saving;
    await open(page);
    expect(page.form).toMatchObject({ title: "of others" });
    await page.run("restoreHeldPaperFormDraft");
    expect(page.form).toMatchObject({ title: "typed since" });
  });

  test("is on offer over what others saved in the same field, where it was brought back from a draft", async () => {
    using first = new Desk("");
    first.storedAt = "2026-12-30";
    await open(first);
    void first.run("setTitleOnHeldPaper", "older title");
    using page = first.reopened("");
    await open(page);
    const saving = page.run("submitHeldPaper");
    await Bun.sleep(0);
    await page.run("restoreHeldPaperFormDraft");
    [page.storedAt, page.storedTitle] = [savedAt, "of others"];
    for (const call of page.calls) if (call.key === "update") (call.args[1] as { title: string }).title = "of others";
    await page.settle();
    await saving;
    await open(page);
    expect(page.form).toMatchObject({ title: "of others" });
    await page.run("restoreHeldPaperFormDraft");
    expect(page.form).toMatchObject({ title: "older title" });
  });

  test("is there at once where the form is asked for again right after it was typed", async () => {
    using page = new Desk("");
    await open(page);
    const saving = page.run("submitHeldPaper");
    await Bun.sleep(0);
    const reading = page.run("editHeldPaper", STORED, { draftScope: `id:${STORED}` });
    void page.run("setTitleOnHeldPaper", "typed since");
    const [update, read] = page.calls.splice(0);
    page.storedAt = savedAt;
    update?.answer();
    await saving;
    read?.answer();
    await reading;
    expect(page.form).toMatchObject({ title: "typed since" });
    expect(page.state.heldPaperFormDraft).toMatchObject({ pending: null, appliedAt: expect.any(Date) });
  });

  test("is kept where it goes back to what the form opened with, and not where it is what was sent", async () => {
    for (const [title, kept] of [
      ["stored", [{ values: { title: "stored" }, baseUpdatedAt: savedAt }]],
      ["sent", []],
    ] as const) {
      const { desk, answered } = await pressed();
      using page = desk;
      for (const typed of ["typed since", title]) void page.run("setTitleOnHeldPaper", typed);
      await answered();
      expect(keptIn(page)).toEqual([...kept]);
    }
  });

  test("is no draft where nothing is typed, where the form has none, or for a new record", async () => {
    const { desk, answered } = await pressed();
    using still = desk;
    await answered();
    expect(keptIn(still)).toEqual([]);

    using off = new Desk("");
    await off.edit(STORED);
    void off.run("setTitleOnHeldPaper", "sent");
    const saving = off.run("submitHeldPaper");
    off.type("typed since");
    await off.settle();
    await saving;
    expect(keptIn(off)).toEqual([]);

    using made = new Desk("");
    void made.run("newHeldPaper", {}, { draftScope: "new:paper" });
    await made.settle();
    void made.run("setTitleOnHeldPaper", "sent");
    const making = made.run("submitHeldPaper");
    made.type("typed since");
    await made.settle();
    await making;
    expect(made.kept()).toEqual([]);
  });

  test("goes on with the whole form where the save fails", async () => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.type("typed since");
    await answered("refuse");
    expect(page.form).toMatchObject({ id: STORED, title: "sent", body: "typed since" });
    expect(keptIn(page)).toEqual([
      { values: { title: "sent", body: "typed since" }, baseUpdatedAt: new Date("2026-12-31").toISOString() },
    ]);
  });

  test.each([
    ["the dialog was closed", (desk: Desk) => void desk.set({ heldPaperModal: null })],
    ["a detail page was opened", (desk: Desk) => void desk.run("viewHeldPaper", OTHER)],
    ["another record's form was opened", (desk: Desk) => void desk.run("editHeldPaper", OTHER, { draftScope: "id:b" })],
    ["a new form was opened", (desk: Desk) => void desk.run("newHeldPaper", {}, { draftScope: "new:paper" })],
  ])("is the same draft where %s before the answer", async (_, leave) => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.type("typed since");
    leave(page);
    await answered();
    expect(keptIn(page)).toEqual([{ values: { body: "typed since" }, baseUpdatedAt: savedAt }]);
  });

  test.each([
    ["reset", () => undefined],
    ["left and reset", (desk: Desk) => void desk.run("viewHeldPaper", OTHER)],
  ])("goes where the form was %s before the answer", async (_, leave) => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.type("typed since");
    leave(page);
    void page.run("resetHeldPaper");
    await answered();
    expect(keptIn(page)).toEqual([]);
  });

  test("brings nothing back that was thrown away with a draft before the answer", async () => {
    using first = new Desk("");
    await open(first);
    void first.run("setTitleOnHeldPaper", "half typed");
    using page = first.reopened("");
    await open(page);
    const saving = page.run("submitHeldPaper");
    await Bun.sleep(0);
    void page.run("discardHeldPaperFormDraft");
    expect(page.form.title).toBe("stored");
    page.storedAt = savedAt;
    await page.settle();
    await saving;
    expect(keptIn(page)).toEqual([]);
  });

  test("is what was typed into the form that a read under way opened anew, without the values from before", async () => {
    using page = new Desk("");
    await open(page);
    const reading = page.run("editHeldPaper", STORED, { draftScope: `id:${STORED}` });
    void page.run("setTitleOnHeldPaper", "sent");
    const saving = page.run("submitHeldPaper");
    await Bun.sleep(0);
    const [read, update] = page.calls.splice(0);
    read?.answer();
    await reading;
    expect(page.form).toMatchObject({ id: STORED, title: "stored" });
    page.type("typed since");
    page.storedAt = savedAt;
    update?.answer();
    await saving;
    expect(keptIn(page)).toEqual([{ values: { body: "typed since" }, baseUpdatedAt: savedAt }]);
  });

  test("is measured by the second save where the form is saved twice", async () => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.type("sent next");
    const again = page.run("submitHeldPaper");
    await Bun.sleep(0);
    const [first, second] = page.calls.splice(0);
    void page.run("setTitleOnHeldPaper", "typed last");
    first?.answer();
    await until(() => page.form.id === null);
    expect(keptIn(page)).toEqual([{ values: { title: "typed last", body: "sent next" }, baseUpdatedAt: savedAt }]);
    page.storedAt = laterAt;
    second?.answer();
    await again;
    await answered();
    expect(keptIn(page)).toEqual([{ values: { title: "typed last" }, baseUpdatedAt: laterAt }]);
  });

  test("is none once a second save has it", async () => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.type("sent next");
    const again = page.run("submitHeldPaper");
    await answered();
    await again;
    expect(keptIn(page)).toEqual([]);
  });
});

describe("what is typed during a save beside another draft", () => {
  /** An edit of an older version, on offer in the form that is open. */
  const offered = async () => {
    const first = new Desk("");
    first.storedAt = "2026-12-30";
    await open(first);
    void first.run("setTitleOnHeldPaper", "older title");
    const desk = first.reopened("");
    await open(desk);
    expect(desk.state.heldPaperFormDraft?.pending).not.toBeNull();
    desk.type("sent");
    const saving = desk.run("submitHeldPaper");
    desk.storedAt = savedAt;
    desk.type("typed since");
    return { desk, saving };
  };

  test("is kept alone where the save takes the offered one along", async () => {
    const { desk, saving } = await offered();
    using page = desk;
    await page.settle();
    await saving;
    expect(keptIn(page)).toEqual([{ values: { body: "typed since" }, baseUpdatedAt: savedAt }]);
  });

  test("is kept where it was typed, and the form left, in the very millisecond of the press", async () => {
    using first = new Desk("");
    first.storedAt = "2026-12-30";
    await open(first);
    void first.run("setTitleOnHeldPaper", "older title");
    using page = first.reopened("");
    await open(page);
    page.type("sent");
    setSystemTime(new Date());
    try {
      const saving = page.run("submitHeldPaper");
      page.type("typed since");
      void page.run("editHeldPaper", OTHER, { draftScope: "id:b" });
      await page.settle();
      await saving;
    } finally {
      setSystemTime();
    }
    expect(keptIn(page)).toMatchObject([{ values: { body: "typed since" } }]);
  });

  test("stays with one that is on offer, and both are offered again, where another form was opened", async () => {
    const { desk, saving } = await offered();
    using page = desk;
    void page.run("editHeldPaper", OTHER, { draftScope: "id:b" });
    await page.settle();
    await saving;
    await open(page);
    expect(page.form).toMatchObject({ title: "stored", body: "" });
    await page.run("restoreHeldPaperFormDraft");
    expect(page.form).toMatchObject({ title: "older title", body: "typed since" });
  });

  test("leaves what another tab keeps of the same record, and comes after it", async () => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.kept();
    const [{ key } = { key: "" }] = recordsOf(page);
    const other = { ...(JSON.parse(window.localStorage.getItem(key) ?? "{}") as object), savedAt: laterAt };
    const ofTab = { ...other, form: { id: STORED, title: "of a tab", body: "" }, changed: ["title"] };
    window.localStorage.setItem(key, JSON.stringify(ofTab));
    page.type("typed since");
    window.localStorage.setItem(key, JSON.stringify(ofTab));
    await answered();
    const kept = recordsOf(page);
    expect(kept.find((record) => record.key === key)?.values).toEqual({ title: "of a tab" });
    expect(kept.find((record) => record.key !== key)).toMatchObject({
      values: { body: "typed since" },
      baseUpdatedAt: savedAt,
    });
  });
});

describe("whose draft it is that was typed during a save", () => {
  const ann = () => tokenOf("ann");

  test("is theirs who signed in meanwhile over what they typed as a visitor", async () => {
    const { desk, answered } = await pressed();
    using page = desk;
    page.type("typed since");
    await signsIn(ann)(page);
    await answered();
    expect(page.kept()).toEqual([["ann", "typed since"]]);
    expect(keptIn(page)).toEqual([{ values: { body: "typed since" }, baseUpdatedAt: savedAt }]);
  });

  test("stays with its person where their session ended by itself", async () => {
    const { desk, answered } = await pressed(ann());
    using page = desk;
    page.type("typed since");
    await sessionEnds(page);
    await answered();
    expect(page.kept()).toEqual([["ann", "typed since"]]);
  });

  test.each([
    ["signed out", signsOut],
    ["made way for another person", bobSignsIn],
  ])("is nobody's once they have %s", async (_, move) => {
    const { desk, answered } = await pressed(ann());
    using page = desk;
    page.type("typed since");
    await move(page);
    await answered();
    expect(page.kept().filter(([who]) => who !== "ann")).toEqual([]);
    await open(page);
    expect(page.form.body).toBe("");
  });
});

describe("of every kind of field", () => {
  const first: Fields = { ...blank, ...firstFieldsOf("a") };
  const Input = via((f) => ({ title: f(String), marks: f(Map, { of: String }) }));
  const Obj = via(Input, () => ({}));
  const Light = via(Obj, ["title"] as const, () => ({}));
  const Full = via(Obj, Light, () => ({}));
  const marked = ConstantRegistry.buildModel(
    "markedPaper",
    Input,
    Obj,
    Full,
    Light,
    via(Full, () => ({})),
    {},
  );
  let roots = 0;

  const storeOf = (refName: string, cnst: unknown, readOf: (version: number) => object) => {
    const signal = stubSignal(refName, cnst, { prefix: refName, endpoint: {}, slice: { "": { args: [] } } });
    const Model = refName.charAt(0).toUpperCase() + refName.slice(1);
    let version = 1;
    const answer = Promise.withResolvers<void>();
    const named: unknown[] = [];
    Object.assign(signal.fetch, {
      [refName]: async () => readOf(version),
      [`update${Model}`]: async (_id: string, _data: object, policy: { changed: string[] }) => {
        named.push(policy.changed);
        version += 1;
        await answer.promise;
        return readOf(version);
      },
      [`create${Model}`]: async () => {
        await answer.promise;
        return readOf(version);
      },
    });
    class KindStore extends store(signal, () => ({})) {}
    StoreRegistry.register(KindStore);
    const instance = new StoreInstance(StoreRegistry.merge(`kindRoot${++roots}`, KindStore));
    const id = (readOf(1) as { id: string }).id;
    const run = (action: string, ...args: unknown[]) => instance.do[action]?.(...args) as Promise<void>;
    const edit = async () => {
      await run(`edit${Model}`, id, { draftScope: `id:${id}` });
      await Bun.sleep(1);
    };
    const formOf = () => (instance.get() as Record<string, unknown>)[`${refName}Form`] as Record<string, unknown>;
    /** Saves, types into `field` before the answer and opens the record again. */
    const typedDuring = async (field: string, value: unknown) => {
      await edit();
      const saving = run(`submit${Model}`);
      await run(`set${field.charAt(0).toUpperCase()}${field.slice(1)}On${Model}`, value);
      answer.resolve();
      await saving;
      await edit();
      return formOf()[field];
    };
    return { typedDuring, run, named, Model, formOf, answer };
  };

  test.each(planFields.filter((field) => field !== "pin"))("comes back as it was typed: %s", async (field) => {
    using _page = new Desk("");
    const visits = storeOf("planVisit", visitConstant, (version) => fullOf("a", { fields: first, version }));
    const typed = heldOf({ [field]: newValueOf(field, 7) })[field];
    expect(JSON.stringify(await visits.typedDuring(field, typed))).toBe(JSON.stringify(typed));
    await visits.run("submitPlanVisit");
    expect(visits.named.at(-1)).toEqual([field]);
  });

  test("goes on in a new form that is brought again, without what the model had made for one thrown away", async () => {
    using _page = new Desk("");
    const visits = storeOf("planVisit", visitConstant, (version) => fullOf("a", { fields: first, version }));
    const { title, day, stay } = heldOf(first);
    const open = async () => {
      await visits.run("newPlanVisit", { title, day, stay }, { draftScope: "new:visit" });
      await Bun.sleep(1);
    };
    await open();
    await visits.run("setTitleOnPlanVisit", "half typed");
    await open();
    expect(visits.formOf().title).toBe("half typed");
    const typed: object[] = [];
    const onFormSaved = (_: object, since: object) => void typed.push(since);
    const saving = visits.run("createPlanVisitInForm", { onFormSaved });
    await visits.run("discardPlanVisitFormDraft");
    await visits.run("setMemoOnPlanVisit", "typed since");
    visits.answer.resolve();
    await saving;
    expect(typed).toEqual([{ memo: "typed since" }]);
  });

  test("leaves a secret out", async () => {
    using _page = new Desk("");
    const visits = storeOf("planVisit", visitConstant, (version) => fullOf("a", { fields: first, version }));
    expect(await visits.typedDuring("pin", "1234")).not.toBe("1234");
    expect(window.localStorage.length ? JSON.stringify({ ...window.localStorage }) : "").not.toContain("1234");
  });

  test("comes back as it was typed: a map", async () => {
    using _page = new Desk("");
    const papers = storeOf(
      "markedPaper",
      marked,
      (version) =>
        new Full({
          id: STORED,
          title: "a",
          marks: new Map([["x", "1"]]),
          updatedAt: new Date(version * 1_000),
        } as never),
    );
    const typed = new Map([
      ["x", "1"],
      ["y", "2"],
    ]);
    expect(await papers.typedDuring("marks", typed)).toEqual(typed);
  });
});
