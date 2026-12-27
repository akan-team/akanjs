import { describe, expect, test } from "bun:test";
import { WorkspaceSourceFiles } from "../quality/workspaceSourceFiles";
import { VerifyUnchosenDates } from "./verifyUnchosenDates";

const constant = "apps/shop/lib/visit/visit.constant.ts";
const template = "apps/shop/lib/visit/Visit.Template.tsx";
const page = "apps/shop/page/visits.tsx";
const modelOf = (name: string, field: string) =>
  `import { via } from "akanjs/constant";\nexport class ${name}Input extends via((field) => ({\n  title: field(String),\n  ${field},\n})) {}\n`;
const shop = {
  [constant]: modelOf("Visit", "dueAt: field(Date)"),
  "apps/shop/lib/visit/visit.dictionary.ts": 'dueAt: t(["Due", "마감"])',
  [template]: "<Field.Text value={visitForm.title} onChange={st.do.setTitleOnVisit} />",
  [page]: "<Model.New slice={fetch.slice.visitInPublic}><Visit.Template.General /></Model.New>",
};
const found = async (changes: Record<string, string> = {}, files: string[] = []) => {
  const tree = new Map(Object.entries({ ...shop, ...changes }));
  const diagnostics = await VerifyUnchosenDates.found("/", "apps/shop", files, WorkspaceSourceFiles.ofTree("/", tree));
  return diagnostics.map(({ file, line, code, severity }) => `${file}:${line} ${severity} ${code}`);
};
const named = [`${constant}:4 warning akan.form.unchosen-date`];

describe("VerifyUnchosenDates", () => {
  test("names a required date that a new form is saved without", async () => {
    expect(await found()).toEqual(named);
    expect(await found({ [page]: "<a onClick={() => void st.do.newVisit({ title })} />" })).toEqual(named);
    const [diagnostic] = await VerifyUnchosenDates.found(
      "/",
      "apps/shop",
      [],
      WorkspaceSourceFiles.ofTree("/", new Map(Object.entries(shop))),
    );
    expect(diagnostic?.message).toBe(
      "no form of apps/shop shows the required date dueAt: visits.tsx saves a new visit with 1969-12-31",
    );
  });

  test.each([
    ["is optional", { [constant]: modelOf("Visit", "dueAt: field(Date).optional()") }],
    ["has a default", { [constant]: modelOf("Visit", "dueAt: field(Date, { default: () => dayjs() })") }],
    ["is a list", { [constant]: modelOf("Visit", "dueAt: field([Date])") }],
    ["is shown", { [template]: "<Field.Date value={visitForm.dueAt} onChange={st.do.setDueAtOnVisit} />" }],
    ["is set by its setter alone", { "apps/shop/ui/Later.tsx": "st.do.setDueAtOnVisit(dayjs())" }],
    ["is given by the button", { [page]: "<Model.New partial={{ dueAt }} slice={fetch.slice.visit} />" }],
    ["is set by the service", { "apps/shop/lib/visit/visit.service.ts": "data.dueAt = dayjs();" }],
    ["may be given by a value one cannot read", { [page]: "<Model.New partial={seed} slice={fetch.slice.visit} />" }],
    ["may be given by a spread", { [page]: "st.do.newVisit({ ...seed })" }],
    ["may be in a form set as a whole", { "apps/shop/lib/visit/visit.store.ts": "this.set({ visitForm: seed })" }],
    ["is of a model no new form is opened for", { [page]: "<Load.Edit slice={fetch.slice.visit} />" }],
  ])("says nothing of a date that %s", async (_case, changes) => {
    expect(await found(changes)).toEqual([]);
  });

  test("takes a slice for the model with the longest name it starts with", async () => {
    const visitor = "apps/shop/lib/visitor/visitor.constant.ts";
    const changes = {
      [visitor]: modelOf("Visitor", "bornAt: field(Date)"),
      [page]: "<Model.NewWrapper slice={fetch.slice.visitorInOrg} />",
    };
    expect(await found(changes)).toEqual([`${visitor}:4 warning akan.form.unchosen-date`]);
  });

  test("is asked of a change that takes part in it", async () => {
    expect(await found({}, [constant])).toEqual(named);
    expect(await found({}, [page])).toEqual(named);
    expect(await found({ "apps/shop/ui/Other.tsx": "<b />" }, ["apps/shop/ui/Other.tsx"])).toEqual([]);
    expect(await found({}, ["apps/shop/lib/visit/visit.service.ts"])).toEqual([]);
  });
});
