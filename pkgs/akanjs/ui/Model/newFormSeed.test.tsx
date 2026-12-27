import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { type Dayjs, dayjs } from "akanjs/base";
import { act, type ReactNode } from "react";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

interface SeedForm {
  title: string;
  day: Dayjs;
  at: Dayjs;
  token: string;
}
type SeedStore = Record<string, (...args: unknown[]) => Promise<void>>;

let New: typeof import("./New").default;
let EditModal: typeof import("./EditModal").default;
let Edit: typeof import("../Load/Edit").default;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let asked = 0;
let unmount: (() => void) | null = null;

const slice = { refName: "seedTestItem", sliceName: "seedTestItem", argLength: 0 };
const inProject = { refName: "seedTestItem", sliceName: "seedTestItemInProject", argLength: 1 };
const day = dayjs("2026-03-15");
const formNow = () => (st.get() as unknown as { seedTestItemForm: SeedForm }).seedTestItemForm;
const isOpen = () => (st.get() as unknown as { seedTestItemModal: string | null }).seedTestItemModal === "edit";

beforeAll(async () => {
  setTestEnv("newformseedtest");
  const { storeMaker } = await itemFixtureOf("seedTestItem", (field) => ({
    day: field(Date),
    at: field(Date, { default: () => dayjs(1000) }),
    token: field(String, { default: () => `token-${(asked += 1)}` }),
  }));
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["seedTestItem", ["latest"]]]) },
    msg: {},
  } as never);
  makeStore = storeMaker({
    root: "newFormSeedRoot",
    namedSlices: { InProject: { args: [{ type: "param", name: "projectId", refName: "String" }] } },
    calls: {
      seedTestItemList: mock(async () => []),
      seedTestItemListInProject: mock(async () => []),
      createSeedTestItem: mock(async (input: object) => ({ ...input, id: "s1" })) as never,
    },
  });
  ({ st } = await import("akanjs/store"));
  ({ default: New } = await import("./New"));
  ({ default: EditModal } = await import("./EditModal"));
  ({ default: Edit } = await import("../Load/Edit"));
});
beforeEach(() => {
  makeStore();
  st.set({ seedTestItemModal: null } as never);
});
afterEach(() => {
  unmount?.();
  unmount = null;
});

const seedDo = () => st.do as unknown as SeedStore;
const show = async (node: ReactNode) => {
  unmount?.();
  const mounted = await mountSuspense(node);
  unmount = mounted.unmount;
  return mounted.container;
};
const press = async (partial?: Partial<SeedForm>, of = slice) => {
  const container = await show(
    <New slice={of} partial={partial} draft={false}>
      <div>form</div>
    </New>,
  );
  await act(async () => container.querySelector<HTMLElement>('[data-akan-action^="newSeedTestItem"]')?.click());
  await waitFor(isOpen);
  const form = formNow();
  await act(async () => seedDo().resetSeedTestItem());
  return form;
};
const openPage = async (edit: Partial<SeedForm>) => {
  await show(
    <EditModal slice={slice} edit={edit as never} type="form" draft={false}>
      <div>form</div>
    </EditModal>,
  );
  await waitFor(isOpen);
  return formNow();
};

describe("a new form opened by Model.New", () => {
  test("shows the dates its partial names, and asks a worked-out default once for each form", async () => {
    const form = await press({ title: "seeded", day, at: day });
    expect([form.title, form.day.valueOf(), form.at.valueOf()]).toEqual(["seeded", day.valueOf(), day.valueOf()]);
    const before = asked;
    expect((await press()).token).toBe(`token-${before + 1}`);
    expect((await press()).at.valueOf()).toBe(1000);
  });

  test("begins with what the app gave to `init<Model>`, under what its partial names", async () => {
    await act(async () => seedDo().initSeedTestItem({ default: { title: "app", day, token: "app", at: day } }));
    const form = await press();
    expect([form.title, form.token]).toEqual(["app", "app"]);
    expect([form.day.valueOf(), form.at.valueOf()]).toEqual([day.valueOf(), day.valueOf()]);
    expect(await press({ title: "seeded" })).toMatchObject({ title: "seeded", token: "app" });
  });
});

describe("a new form a page opens from its own seed", () => {
  test("begins again with the seed after a save, its worked-out default asked anew", async () => {
    const { token } = await openPage({ title: "seeded", day });
    await act(async () => seedDo().createSeedTestItemInForm());
    expect(formNow()).toMatchObject({ title: "seeded", token: `token-${asked}` });
    expect(formNow().day.valueOf()).toBe(day.valueOf());
    expect(formNow().token).not.toBe(token);
  });

  test("does not take over a worked-out default that the page before it named", async () => {
    expect((await openPage({ token: "first page" })).token).toBe("first page");
    act(() => st.set({ seedTestItemModal: null } as never));
    expect((await openPage({ title: "second" })).token).toBe(`token-${asked}`);
  });
});

describe("the page of every item, after the page of one project gave its slice a default", () => {
  const project = { title: "project A", day, token: "project A", at: day };
  const shownIn = ({ title, day, at, token }: SeedForm) => [title, day.valueOf(), at.valueOf(), token];
  const ofProject = ["project A", day.valueOf(), day.valueOf(), "project A"];
  beforeEach(async () => {
    await act(async () => seedDo().initSeedTestItemInProject("A", { default: project }));
  });

  test("opens by Model.New a form without it, and the project's own button one with it", async () => {
    expect(shownIn(await press())).toEqual(["", -1, 1000, `token-${asked}`]);
    expect(shownIn(await press({ title: "seeded", day: undefined }))).toEqual(["seeded", -1, 1000, `token-${asked}`]);
    expect(shownIn(await press({}, inProject))).toEqual(ofProject);
    await act(async () => seedDo().newSeedTestItem());
    expect(shownIn(formNow())).toEqual(ofProject);
  });

  test("opens by Load.Edit a form without it, also after a save", async () => {
    await show(
      <Edit slice={slice} edit={{ title: "seeded" } as never} type="form" draft={false}>
        <div>form</div>
      </Edit>,
    );
    await waitFor(isOpen);
    expect(shownIn(formNow())).toEqual(["seeded", -1, 1000, `token-${asked}`]);
    await act(async () => seedDo().createSeedTestItemInForm());
    expect(shownIn(formNow())).toEqual(["seeded", -1, 1000, `token-${asked}`]);
    await act(async () => seedDo().newSeedTestItem());
    expect(shownIn(formNow())).toEqual(["seeded", -1, 1000, `token-${asked}`]);
  });
});
