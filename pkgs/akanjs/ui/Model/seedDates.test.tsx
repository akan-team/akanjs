import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type Dayjs, dayjs } from "akanjs/base";
import type { ConstantCls } from "akanjs/constant";
import { act, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "datedVisit";
const slice = { refName, sliceName: refName, argLength: 0 } as never;
const [day, other, given] = [dayjs("2026-03-15T09:00:00Z"), dayjs("2026-07-01"), dayjs("2026-10-10")];
const unset = dayjs(-1);
const dueOwn = dayjs(5000);
let opened = 0;
let codes = 0;

interface VisitForm {
  title: string;
  day: Dayjs;
  leftOn: Dayjs | null;
  dueOn: Dayjs;
  at: Dayjs;
  endsAt: Dayjs | null;
  span: { from: Dayjs };
  spans: { from: Dayjs }[];
  times: Dayjs[];
  code: string;
}

let Full: ConstantCls;
let New: typeof import("./New").default;
let NewWrapper: typeof import("./NewWrapper").default;
let Edit: typeof import("../Load/Edit").default;
let StoreRegistry: typeof import("../../store/storeRegistry").StoreRegistry;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
const created = mock(async (input: object) => ({ ...input, id: "v1" }));

beforeAll(async () => {
  setTestEnv("seeddatestest");
  const { ConstantRegistry, via } = await import("akanjs/constant");
  class DatedSpan extends via((field) => ({ from: field(Date), until: field(Date).optional() })) {}
  ConstantRegistry.buildScalar("datedSpan", DatedSpan, {});
  const fixture = await itemFixtureOf(refName, (field) => ({
    day: field(Date),
    leftOn: field(Date).optional(),
    dueOn: field(Date, { default: dueOwn }),
    at: field(Date, { default: () => dayjs((opened += 1) * 1000) }),
    endsAt: field(Date, { default: () => dueOwn }).optional(),
    span: field(DatedSpan),
    spans: field([DatedSpan]),
    times: field([Date]),
    code: field(String, { default: () => `code-${(codes += 1)}` }),
  }));
  Full = fixture.Full as never;
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
    msg: {},
  } as never);
  makeStore = fixture.storeMaker({
    root: "seedDatesRoot",
    calls: {
      createDatedVisit: created as never,
      datedVisitList: mock(async () => []),
      datedVisitInsight: mock(async () => new fixture.Insight()),
    },
  });
  ({ st } = await import("akanjs/store"));
  ({ StoreRegistry } = await import("../../store/storeRegistry"));
  ({ default: New } = await import("./New"));
  ({ default: NewWrapper } = await import("./NewWrapper"));
  ({ default: Edit } = await import("../Load/Edit"));
});
let unmount: (() => unknown) | null = null;
const close = async () => {
  await unmount?.();
  unmount = null;
  act(() => st.set({ datedVisitModal: null } as never));
};
beforeEach(async () => {
  spyOn(console, "warn").mockImplementation(() => undefined);
  makeStore();
  localStorage.clear();
  await close();
});
afterEach(close);

const run = (action: string, ...args: unknown[]) =>
  act(async () => (st.do as unknown as Record<string, (...args: unknown[]) => Promise<void>>)[action](...args));
const state = () => st.get() as unknown as { [key: string]: unknown };
const form = () => state().datedVisitForm as VisitForm;
const timeOf = (field: keyof VisitForm) => form()[field]?.valueOf();
const isChanged = () => StoreRegistry.instance.hasChangedForm();

const show = async (node: ReactNode, isPressed: boolean) => {
  await close();
  const surface = new AgenticSurface();
  ({ unmount } = await mountSuspense(<AgentProvider surface={surface}>{node}</AgentProvider>));
  if (isPressed) {
    await waitFor(() => surface.snapshot().tools.some(({ name }) => name === "newDatedVisit"));
    await act(async () => void (await surface.call("newDatedVisit", {})));
  }
  await waitFor(() => state().datedVisitModal === "edit");
};
const body = <p>visit form</p>;
const openers: [string, (seed?: object) => Promise<void>][] = [
  [
    "Model.New",
    (seed) =>
      show(
        <New slice={slice} partial={seed}>
          {body}
        </New>,
        true,
      ),
  ],
  [
    "Model.NewWrapper",
    (seed) =>
      show(
        <NewWrapper slice={slice} partial={seed}>
          {body}
        </NewWrapper>,
        true,
      ),
  ],
  [
    "Load.Edit",
    (seed = {}) =>
      show(
        <Edit slice={slice} type="form" edit={seed as never}>
          {body}
        </Edit>,
        false,
      ),
  ],
];

describe.each(openers)("a date named to %s", (name, open) => {
  test("is what the form shows, beside the default of a date nobody named", async () => {
    await open({ title: "seeded", day, dueOn: day.toDate(), leftOn: day.toISOString() });
    expect(form().title).toBe("seeded");
    expect([timeOf("day"), timeOf("dueOn"), timeOf("leftOn")]).toEqual(Array(3).fill(day.valueOf()));
    expect(timeOf("at")).toBe(opened * 1000);
    await open({ at: day });
    expect([timeOf("at"), timeOf("day"), timeOf("dueOn")]).toEqual([day.valueOf(), -1, dueOwn.valueOf()]);
  });

  test("arrives inside an embedded value and a list too", async () => {
    await open({ span: { from: day }, spans: [{ from: day }, { from: other }], times: [day, other] });
    expect([form().span.from, ...form().spans.map(({ from }) => from), ...form().times].map(Number)).toEqual(
      [day, day, other, day, other].map(Number),
    );
  });

  test("wins over the one `init<Model>` gave, which stays for the forms after it", async () => {
    await run("initDatedVisit", { default: { day: given, at: given } });
    await open({ day });
    expect([timeOf("day"), timeOf("at")]).toEqual([day.valueOf(), given.valueOf()]);
    await open({ day: undefined });
    expect([timeOf("day"), timeOf("at")]).toEqual([given.valueOf(), given.valueOf()]);
  });

  test("as `null` empties an optional date, and is no choice for a required one", async () => {
    await open({ endsAt: null, leftOn: null, day: null, dueOn: null });
    expect([form().endsAt, form().leftOn]).toEqual([null, null]);
    expect([timeOf("day"), timeOf("dueOn")]).toEqual([-1, dueOwn.valueOf()]);
  });

  test("as `undefined`, unset or no date at all leaves the form the default", async () => {
    await run("initDatedVisit", { default: { day: given } });
    for (const seed of [{ day: undefined, endsAt: undefined }, { day: unset }, { day: "no date" }]) {
      await open(seed);
      expect([timeOf("day"), timeOf("endsAt")]).toEqual([given.valueOf(), dueOwn.valueOf()]);
    }
  });

  test("is not one that a model handed over whole came with", async () => {
    await run("initDatedVisit", { default: { day: given, at: given } });
    await open(new Full().set({ title: "whole" }));
    expect([form().title, timeOf("day"), timeOf("at")]).toEqual(["whole", given.valueOf(), given.valueOf()]);
  });

  test("reaches neither the blank form after a save, nor the next page, nor `default<Model>`", async () => {
    await open({ title: "seeded", day, at: day, dueOn: day });
    await run("createDatedVisitInForm");
    const others = () => [timeOf("day"), timeOf("at"), timeOf("dueOn")];
    expect(created).toHaveBeenCalled();
    expect(others()).toEqual([-1, opened * 1000, dueOwn.valueOf()]);
    await open({ title: "next" });
    expect([form().title, ...others()]).toEqual(["next", -1, opened * 1000, dueOwn.valueOf()]);
    expect((state().defaultDatedVisit as VisitForm).day.valueOf()).toBe(-1);
  });

  test("gives way to the one an app sets by hand once the form is open", async () => {
    await open({ day });
    await run("setDayOnDatedVisit", other);
    expect(timeOf("day")).toBe(other.valueOf());
    await open({ title: "without a date" });
    await run("setDayOnDatedVisit", day);
    expect(timeOf("day")).toBe(day.valueOf());
  });

  test("is no change of the form, so nothing is kept as a draft until somebody types", async () => {
    const drafts = () => Object.keys(localStorage).filter((key) => key.startsWith("akan.draft."));
    await open({ title: "seeded", day });
    if (name !== "Model.NewWrapper") await waitFor(() => !!document.body.textContent?.includes("visit form"));
    expect(state().datedVisitFormDraft).not.toBeNull();
    StoreRegistry.instance.flushDrafts();
    expect([isChanged(), drafts().length]).toEqual([false, 0]);
    await run("setTitleOnDatedVisit", "typed");
    StoreRegistry.instance.flushDrafts();
    await waitFor(() => drafts().length === 1);
    expect(isChanged()).toBe(true);
    await open({ title: "seeded", day });
    await waitFor(() => form().title === "typed");
    expect(timeOf("day")).toBe(day.valueOf());
  });
});

describe("a page that keeps its seed as the default", () => {
  const pages: [string, (seed: object) => ReactNode, boolean][] = [
    [
      "Load.Edit",
      (seed) => (
        <Edit slice={slice} type="form" edit={seed as never}>
          {body}
        </Edit>
      ),
      false,
    ],
    [
      "Model.NewWrapper with `setDefault`",
      (seed) => (
        <NewWrapper setDefault slice={slice} partial={seed}>
          {body}
        </NewWrapper>
      ),
      true,
    ],
  ];

  test.each(pages)(
    "%s saves each record with a code of its own, and with the one it named",
    async (_, page, pressed) => {
      const savedTwice = async (seed: object) => {
        created.mockClear();
        await show(page(seed), pressed);
        for (const title of ["one", "two"]) {
          await run("setTitleOnDatedVisit", title);
          await run("createDatedVisitInForm", { modal: "edit" });
        }
        await run("newDatedVisit", { title: "three" });
        await run("createDatedVisitInForm");
        return created.mock.calls.map(([input]) => (input as VisitForm).code);
      };
      const codesSent = await savedTwice({ leftOn: day });
      expect([codesSent.length, new Set(codesSent).size]).toEqual([3, 3]);
      expect(await savedTwice({ code: "mine" })).toEqual(["mine", "mine", "mine"]);
    },
  );
});

describe("a page drawn on the server with a date in its seed", () => {
  test("is taken over by the browser without a mismatch, and then shows the date", async () => {
    const Page = () => (
      <AgentProvider surface={new AgenticSurface()}>
        <Edit slice={slice} type="form" draft={false} edit={{ day, at: day } as never}>
          {body}
        </Edit>
        <Shown />
      </AgentProvider>
    );
    const useForm = (st.use as unknown as { datedVisitForm: () => VisitForm }).datedVisitForm;
    const Shown = () => <time>{useForm().day.toISOString()}</time>;
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = await new Response(await renderToReadableStream(<Page />)).text();
    expect(container.querySelector("time")?.textContent).toBe(unset.toISOString());
    const errors: string[] = [];
    const root = await act(async () =>
      hydrateRoot(container, <Page />, { onRecoverableError: (error) => errors.push(String(error)) }),
    );
    unmount = () => {
      act(() => root.unmount());
      container.remove();
    };
    await waitFor(() => container.querySelector("time")?.textContent === day.toISOString());
    expect([errors, timeOf("at")]).toEqual([[], day.valueOf()]);
  });
});
