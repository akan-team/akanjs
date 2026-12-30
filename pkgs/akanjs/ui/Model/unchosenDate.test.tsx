import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { type Dayjs, dayjs } from "akanjs/base";
import { ConstantRegistry, unsetDate, via } from "akanjs/constant";
import { act, type ReactNode, useState } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

class VisitSpan extends via((field) => ({ from: field(Date), until: field(Date).optional() })) {}
ConstantRegistry.buildScalar("visitSpan", VisitSpan, {});

interface VisitForm {
  id: string | null;
  title: string;
  at: Dayjs;
  span: { from: Dayjs };
  spans: { from: Dayjs }[];
  seenAt: Dayjs;
}
interface VisitDo {
  setTitleOnVisitTest: (title: string) => void;
  setAtOnVisitTest: (at: Dayjs) => void;
  setSpanOnVisitTest: (span: { from: Dayjs }) => void;
  setSeenAtOnVisitTest: (seenAt: Dayjs) => void;
  setSpansOnVisitTest: (spans: { from: Dayjs }[]) => void;
  newVisitTest: (partial?: Record<string, unknown>) => void;
  createVisitTestInForm: () => Promise<void>;
}

let Field: typeof import("../Field").Field;
let DatePicker: typeof import("../DatePicker").DatePicker;
let EditModal: typeof import("./EditModal").default;
let AgentBridge: typeof import("../../store/agent/AgentBridge").AgentBridge;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
const created = mock(async (input: VisitForm) => ({ ...input, id: "v1" }));
const said = spyOn(console, "warn");

const day = dayjs("2026-03-15");
const slice = { refName: "visitTest", sliceName: "visitTest", argLength: 0 };
const visitDo = () => st.do as unknown as VisitDo;
const formNow = () => (st.get() as unknown as { visitTestForm: VisitForm }).visitTestForm;
const useForm = () => (st.use as unknown as { visitTestForm: () => VisitForm }).visitTestForm();

beforeAll(async () => {
  setTestEnv("unchosendatetest");
  const { storeMaker } = await itemFixtureOf("visitTest", (field) => ({
    at: field(Date),
    span: field(VisitSpan),
    spans: field([VisitSpan]),
    seenAt: field(Date, { default: () => day }),
  }));
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["visitTest", ["latest"]]]) },
    msg: {},
  } as never);
  makeStore = storeMaker({ root: "unchosenDateRoot", calls: { createVisitTest: created as never } });
  ({ st } = await import("akanjs/store"));
  ({ AgentBridge } = await import("../../store/agent/AgentBridge"));
  ({ default: EditModal } = await import("./EditModal"));
  ({ DatePicker } = await import("../DatePicker"));
  ({ Field } = await import("../Field"));
});
let close: (() => void) | null = null;
afterEach(() => {
  close?.();
  close = null;
  said.mockReset();
  created.mockClear();
});

/** Opens the form with its title filled in, so that only what `draw` shows can hold the button back. */
const openForm = async (draw: (form: VisitForm) => ReactNode) => {
  said.mockImplementation(() => undefined);
  makeStore();
  st.set({ visitTestModal: null } as never);
  const Template = () => <>{draw(useForm())}</>;
  const surface = new AgenticSurface();
  const mounted = await mountSuspense(
    <AgentProvider surface={surface}>
      <EditModal slice={slice} type="form" draft={false}>
        <Template />
      </EditModal>
    </AgentProvider>,
  );
  close = mounted.unmount;
  await act(async () => {
    visitDo().newVisitTest({ title: "Checkup" });
  });
  await waitFor(() => !!mounted.container.querySelector("button"));
  const submit = () => [...mounted.container.querySelectorAll("button")].at(-1) as HTMLButtonElement;
  /** The check of the form waits 100 ms for the typing to pause. */
  const settled = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    return submit().disabled ? "held back" : "can be sent";
  };
  const dates = () => [...mounted.container.querySelectorAll("input")].map((input) => input.value);
  const write = (run: () => void) => act(async () => run());
  return { ...mounted, surface, submit, settled, dates, write };
};

const shown: [string, (form: VisitForm) => ReactNode, () => void][] = [
  [
    "Field.Date with the setter",
    (form) => <Field.Date label="At" value={form.at} onChange={visitDo().setAtOnVisitTest} />,
    () => visitDo().setAtOnVisitTest(day),
  ],
  [
    "Field.Date with a function around the setter, and the time",
    (form) => <Field.Date showTime label="At" value={form.at} onChange={(at) => void visitDo().setAtOnVisitTest(at)} />,
    () => visitDo().setAtOnVisitTest(day),
  ],
  [
    "DatePicker",
    (form) => <DatePicker value={form.at} onChange={(at) => at && visitDo().setAtOnVisitTest(at)} />,
    () => visitDo().setAtOnVisitTest(day),
  ],
  [
    "a field for the date inside a value object",
    (form) => (
      <Field.Date
        label="From"
        value={form.span.from}
        onChange={(from) => void visitDo().setSpanOnVisitTest({ ...form.span, from })}
      />
    ),
    () => visitDo().setSpanOnVisitTest({ from: day }),
  ],
];

describe("a required date nobody chose", () => {
  test.each(shown)("holds the form back while %s asks for it, as an empty text does", async (_name, draw, choose) => {
    const form = await openForm(draw);
    expect([form.dates(), await form.settled()]).toEqual([[""], "held back"]);
    await visitDo().createVisitTestInForm();
    expect(created).not.toHaveBeenCalled();

    await form.write(choose);
    expect(form.dates()[0]).toStartWith("2026-03-15");
    expect(await form.settled()).toBe("can be sent");

    await form.write(() => visitDo().setTitleOnVisitTest(""));
    expect(await form.settled()).toBe("held back");
  });

  test("stays the value the form holds, which an app can tell by `unsetDate`", async () => {
    await openForm(shown[0][1]);
    expect([formNow().at.isSame(unsetDate), formNow().at.toISOString()]).toEqual([true, "1969-12-31T23:59:59.999Z"]);
  });

  test("is sent as before by a form without a field for it, and the console names it once", async () => {
    const form = await openForm(() => null);
    expect(await form.settled()).toBe("can be sent");
    expect(said).not.toHaveBeenCalled();
    for (let time = 0; time < 2; time += 1) {
      await form.write(() => visitDo().newVisitTest({ title: "Checkup", spans: [new VisitSpan(), new VisitSpan()] }));
      await form.write(() => void visitDo().createVisitTestInForm());
    }
    expect(created).toHaveBeenCalledTimes(2);
    expect(created.mock.calls[0]?.[0]).toMatchObject({ title: "Checkup" });
    expect(new Date(created.mock.calls[0]?.[0].at as never).getTime()).toBe(-1);
    expect(said.mock.calls.map(([text]) => /^(\S+) is a required date/.exec(String(text))?.[1])).toEqual([
      "visitTestForm.at",
      "visitTestForm.span.from",
      "visitTestForm.spans.0.from",
    ]);
  });

  test("does not hold a form back that marks its field as optional", async () => {
    const form = await openForm((held) => (
      <>
        <Field.Date nullable label="At" value={held.at} onChange={visitDo().setAtOnVisitTest} />
        <Field nullable label="From">
          <DatePicker value={held.span.from} onChange={() => undefined} />
        </Field>
      </>
    ));
    expect([form.dates(), await form.settled()]).toEqual([["", ""], "can be sent"]);
  });

  test("holds the form back wherever a field shows it empty, also one with a default", async () => {
    const form = await openForm((held) => (
      <Field.Date label="Seen" value={held.seenAt} onChange={visitDo().setSeenAtOnVisitTest} />
    ));
    expect([form.dates(), await form.settled()]).toEqual([["2026-03-15"], "can be sent"]);
    await form.write(() => visitDo().setSeenAtOnVisitTest(unsetDate));
    expect([form.dates(), await form.settled()]).toEqual([[""], "held back"]);
  });

  test("lets the form go once its field has left the screen", async () => {
    let show: (isShown: boolean) => void = () => undefined;
    const Tab = ({ children }: { children: ReactNode }) => {
      const [isShown, setIsShown] = useState(true);
      show = setIsShown;
      return isShown ? children : null;
    };
    const form = await openForm((held) => <Tab>{shown[0][1](held)}</Tab>);
    expect(await form.settled()).toBe("held back");
    await form.write(() => show(false));
    expect(await form.settled()).toBe("can be sent");
    await form.write(() => show(true));
    expect(await form.settled()).toBe("held back");
  });

  test("is none to an agent, and named where its save is refused", async () => {
    const form = await openForm((held) => shown[0][1](held));
    expect(AgentBridge.of().read("visitTestForm")).toMatchObject({ title: "Checkup", at: null, span: { from: null } });
    expect(formNow().at.isSame(unsetDate)).toBe(true);
    await form.settled();
    const refusal = await form.surface.call("submitVisitTest", {}).then(String, String);
    expect(refusal).toContain("No date is chosen yet for at.");

    await act(async () => {
      await form.surface.call("setAtOnVisitTest", { value: "2026-03-15T00:00:00.000Z" });
    });
    expect(AgentBridge.of().read("visitTestForm")).toMatchObject({ at: formNow().at });
    expect(await form.settled()).toBe("can be sent");
  });

  test("is named where an agent or the app wrote an item of a list without it", async () => {
    const draw = (held: VisitForm) => (
      <Field.List
        label="Spans"
        value={held.spans}
        onChange={visitDo().setSpansOnVisitTest}
        onAdd={() => undefined}
        renderItem={() => null}
      />
    );
    const from = "2026-03-15T00:00:00.000Z";
    const form = await openForm(draw);
    await act(async () => {
      await form.surface.call("setSpansOnVisitTest", { value: [{ from }, { until: from }] });
    });
    const refusal = async () => [await form.settled(), await form.surface.call("submitVisitTest", {}).catch(String)];
    const named = "Error: The visitTest form is not ready to submit. No date is chosen yet for spans.1.from.";
    expect(await refusal()).toEqual(["held back", named]);
    expect(AgentBridge.of().read("visitTestForm")).toMatchObject({ spans: [{}, { until: dayjs(from) }] });

    await form.write(() => visitDo().setSpansOnVisitTest([{ from: day }, { from: null as never }]));
    expect(await refusal()).toEqual(["held back", named]);
    await form.write(() => visitDo().setSpansOnVisitTest([{ from: day }, { from: day }]));
    expect(await form.settled()).toBe("can be sent");
  });

  test("is named to an agent beside the text that is empty", async () => {
    const form = await openForm((held) => shown[0][1](held));
    await form.write(() => visitDo().setTitleOnVisitTest(""));
    await form.settled();
    expect(await form.surface.call("submitVisitTest", {}).catch(String)).toBe(
      "Error: The visitTest form is not ready to submit. No date is chosen yet for at. Empty, or holding what the model refuses: title.",
    );
  });
});
