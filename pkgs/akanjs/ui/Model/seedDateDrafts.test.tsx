import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type Dayjs, dayjs } from "akanjs/base";
import type { ConstantCls } from "akanjs/constant";
import { act, type ReactNode, useEffect } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "calVisit";
const slice = { refName, sliceName: refName, argLength: 0 } as never;
const [march, other, july] = ["2026-03-15", "2026-03-20", "2026-07-01"].map((day) => dayjs(`${day}T00:00:00Z`));
const nameOfDay = (value: Dayjs | null | undefined) =>
  !value ? String(value) : value.valueOf() === -1 ? "blank" : value.toISOString();

interface Visit {
  title: string;
  day: Dayjs;
  leftOn: Dayjs | null;
  at: Dayjs;
}
let clock = 1_000;
let tick = 1_000;
let Full: ConstantCls;
let New: typeof import("./New").default;
let NewWrapper: typeof import("./NewWrapper").default;
let EditModal: typeof import("./EditModal").default;
let Edit: typeof import("../Load/Edit").default;
let DateField: typeof import("../Field").Field;
let StoreRegistry: typeof import("../../store/storeRegistry").StoreRegistry;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let saved: Visit[] = [];
const create = mock(async (input: Visit) => {
  saved.push(input);
  return new Full({ ...input, id: String(saved.length).padStart(24, "a") } as never);
});

beforeAll(async () => {
  setTestEnv("seeddatedrafts");
  const fixture = await itemFixtureOf(refName, (field) => ({
    day: field(Date),
    leftOn: field(Date).optional(),
    at: field(Date, { default: () => dayjs((clock += tick)) }),
  }));
  Full = fixture.Full as never;
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/calendar", lang: "en", l }),
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
    msg: {},
  } as never);
  makeStore = fixture.storeMaker({
    root: "seedDateDraftsRoot",
    calls: {
      createCalVisit: create as never,
      calVisitList: mock(async () => []),
      calVisitInsight: mock(async () => new fixture.Insight()),
    },
  });
  ({ st } = await import("akanjs/store"));
  ({ StoreRegistry } = await import("../../store/storeRegistry"));
  ({ default: New } = await import("./New"));
  ({ default: NewWrapper } = await import("./NewWrapper"));
  ({ default: EditModal } = await import("./EditModal"));
  ({ default: Edit } = await import("../Load/Edit"));
  ({ Field: DateField } = await import("../Field"));
});

let unmount: (() => unknown) | null = null;
const close = async () => {
  await unmount?.();
  unmount = null;
  act(() => st.set({ calVisitModal: null } as never));
};
beforeEach(async () => {
  spyOn(console, "warn").mockImplementation(() => undefined);
  saved = [];
  tick = 1_000;
  makeStore();
  localStorage.clear();
  await close();
});
afterEach(close);

const state = () => st.get() as unknown as { [key: string]: any };
const form = () => state().calVisitForm as Visit;
const run = (action: string, ...args: unknown[]) =>
  act(async () => (st.do as unknown as Record<string, (...args: unknown[]) => Promise<void>>)[action](...args));
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const Shown = () => {
  const visitForm = (st.use as unknown as { calVisitForm: () => Visit }).calVisitForm();
  return <DateField.Date label="day" value={visitForm.day} onChange={(st.do as any).setDayOnCalVisit} />;
};
const SetByHand = ({ day }: { day: Dayjs }) => {
  useEffect(() => {
    (st.do as any).setDayOnCalVisit(day);
  }, []);
  return <Shown />;
};

let surface: AgenticSurface;
const show = async (node: ReactNode) => {
  await close();
  surface = new AgenticSurface();
  ({ unmount } = await mountSuspense(<AgentProvider surface={surface}>{node}</AgentProvider>));
};
const press = async (tool = "newCalVisit") => {
  await waitFor(() => surface.snapshot().tools.some(({ name }) => name === tool));
  await act(async () => void (await surface.call(tool, {})));
  await waitFor(() => state().calVisitModal === "edit");
  await settle();
};
const cancel = async () => {
  await act(async () => void (await surface.call("cancelEditOfCalVisit", {})));
  await settle();
};
const flush = async () => {
  StoreRegistry.instance.flushDrafts();
  await settle();
};
const pick = (day: Dayjs | null) => run("setDayOnCalVisit", day);
const type = async (title: string) => {
  await run("setTitleOnCalVisit", title);
  await flush();
};
const drafts = () => Object.keys(localStorage).filter((key) => key.startsWith("akan.draft."));
const shown = () => [form().title, nameOfDay(form().day)];
const isHeldBack = async () => {
  await act(async () => void (await Bun.sleep(500)));
  return !!state().calVisitSubmit.disabled;
};

const Calendar = ({ children = <Shown />, more }: { children?: ReactNode; more?: Record<string, object> }) => (
  <>
    {Object.entries({ march: { day: march }, july: { day: july }, plain: {}, ...more }).map(([name, partial]) => (
      <NewWrapper key={name} slice={slice} namespace={name} partial={partial}>
        <b id={name}>{name}</b>
      </NewWrapper>
    ))}
    <EditModal slice={slice}>{children}</EditModal>
  </>
);
const submitSlowly = async () => {
  const answer = Promise.withResolvers<void>();
  create.mockImplementationOnce(async (input: Visit) => {
    await answer.promise;
    saved.push(input);
    return new Full({ ...input, id: "b".repeat(24) } as never);
  });
  await act(async () => void (st.do as any).createCalVisitInForm());
  return answer;
};
const click = async (name: string) => {
  await act(async () => void document.getElementById(name)?.click());
  await waitFor(() => state().calVisitModal === "edit");
  await settle();
};
const reopen = async (name: string) => {
  await cancel();
  await click(name);
};

describe("a draft whose day a button named", () => {
  beforeEach(async () => {
    await show(<Calendar />);
    await click("march");
  });

  test("takes the day of the button pressed next, and is saved on it", async () => {
    await type("Checkup");
    await reopen("july");
    expect([...shown(), await isHeldBack()]).toEqual(["Checkup", july.toISOString(), false]);
    await act(async () => void (await surface.call("submitCalVisit", {})));
    expect(saved.map(({ title, day }) => [title, nameOfDay(dayjs(day))])).toEqual([["Checkup", july.toISOString()]]);
  });

  test("is told apart by what was touched also when the next button is pressed before it was written", async () => {
    await run("setTitleOnCalVisit", "Checkup");
    await reopen("july");
    expect(shown()).toEqual(["Checkup", july.toISOString()]);
    await pick(other);
    await reopen("march");
    expect(shown()).toEqual(["Checkup", other.toISOString()]);
  });

  test("has a blank day behind a button that names none, and the day of one that does", async () => {
    await type("Checkup");
    await reopen("plain");
    expect([...shown(), await isHeldBack()]).toEqual(["Checkup", "blank", true]);
    await type("Checkup, typed on");
    await reopen("july");
    expect(shown()).toEqual(["Checkup, typed on", july.toISOString()]);
  });

  test("keeps a day somebody picked, over any number of buttons", async () => {
    await pick(other);
    await type("Checkup");
    for (const name of ["july", "plain", "march"] as const) {
      await reopen(name);
      expect(shown()).toEqual(["Checkup", other.toISOString()]);
      await type("Checkup, typed on");
      await type("Checkup");
    }
  });

  test("follows the next button where somebody picked another day and went back", async () => {
    await pick(july);
    await pick(march);
    await type("Checkup");
    await reopen("july");
    expect(shown()).toEqual(["Checkup", july.toISOString()]);
  });

  test("keeps a day somebody emptied empty", async () => {
    await pick(null);
    await type("Checkup");
    await reopen("july");
    expect([form().title, await isHeldBack()]).toEqual(["Checkup", true]);
  });

  test("is gone once its text is cleared again, behind any button", async () => {
    for (const name of ["march", "july", "plain"] as const) {
      await type("Checkup");
      expect(drafts()).toHaveLength(1);
      await reopen(name);
      expect(form().title).toBe("Checkup");
      await type("");
      expect(drafts()).toEqual([]);
    }
  });

  test("goes back to the day of the button pressed when it is discarded", async () => {
    await pick(other);
    await type("Checkup");
    await reopen("july");
    await run("discardCalVisitFormDraft");
    expect([...shown(), drafts().length]).toEqual(["", july.toISOString(), 0]);
    await type("Another");
    await reopen("march");
    expect(shown()).toEqual(["Another", march.toISOString()]);
  });

  test("outlives a save that failed, its day still nobody's", async () => {
    await run("setTitleOnCalVisit", "Checkup");
    const refused = mock(async () => {
      localStorage.clear();
      throw new Error("no answer");
    });
    create.mockImplementationOnce(refused as never);
    await act(async () => void (await (st.do as any).createCalVisitInForm().catch(() => undefined)));
    expect([refused.mock.calls.length, drafts().length]).toEqual([1, 1]);
    await reopen("july");
    expect(shown()).toEqual(["Checkup", july.toISOString()]);
  });

  test("brings back the moment a default gave it, as a draft without a named day does", async () => {
    const at = form().at.valueOf();
    await type("Checkup");
    await reopen("july");
    expect(form().at.valueOf()).toBe(at);
  });
});

test("a draft follows the page too, where the pages differ in the day alone", async () => {
  const Page = ({ day }: { day: Dayjs }) => (
    <Edit slice={slice} type="form" edit={{ day } as never}>
      <Shown />
    </Edit>
  );
  await show(<Page day={march} />);
  await waitFor(() => state().calVisitModal === "edit");
  await type("Checkup");
  await show(<Page day={july} />);
  await waitFor(() => state().calVisitModal === "edit" && form().title === "Checkup");
  expect([...shown(), await isHeldBack()]).toEqual(["Checkup", july.toISOString(), false]);
});

test("an app that sets the very day its button named has not picked it for its person", async () => {
  await show(
    <Calendar>
      <SetByHand day={march} />
    </Calendar>,
  );
  await click("march");
  await type("Checkup");
  await show(<Calendar />);
  await click("july");
  expect(shown()).toEqual(["Checkup", july.toISOString()]);
});

describe("behind a button that names no date", () => {
  const record = () => {
    const { savedAt, ...kept } = JSON.parse(localStorage.getItem(drafts()[0]) as string) as Record<string, unknown>;
    return kept;
  };

  test("a draft is kept as before dates could be named: whole, with the hash of the form it was typed into", async () => {
    await show(<Calendar />);
    await click("plain");
    const { baseHash } = state().calVisitFormDraft as { baseHash: string };
    await type("Checkup");
    expect(Object.keys(record()).sort()).toEqual(["baseHash", "baseUpdatedAt", "form", "v"]);
    expect(record().baseHash).toBe(baseHash);
    await reopen("plain");
    await type("Checkup, typed on");
    expect(record().baseHash).toBe(baseHash);
  });

  test("a draft keeps the day it has, a blank one too, behind a button that names one", async () => {
    await show(<Calendar />);
    await click("plain");
    await type("Checkup");
    await reopen("july");
    expect([...shown(), await isHeldBack()]).toEqual(["Checkup", "blank", true]);
    await type("");
    expect(drafts()).toEqual([]);
    await reopen("plain");
    await pick(july);
    await type("Checkup");
    await reopen("july");
    await type("Checkup, typed on");
    await reopen("plain");
    expect(shown()).toEqual(["Checkup, typed on", july.toISOString()]);
  });

  test("a restored form that is emptied again leaves no draft, also after a day was picked and emptied", async () => {
    await show(<Calendar />);
    await click("plain");
    await type("Checkup");
    await reopen("plain");
    await run("setLeftOnOnCalVisit", other);
    await run("setLeftOnOnCalVisit", null);
    await type("");
    expect(drafts()).toEqual([]);
  });

  test("a draft begun behind one that does keeps a day picked here", async () => {
    await show(<Calendar />);
    await click("march");
    await type("Checkup");
    await reopen("plain");
    await pick(other);
    await type("");
    await reopen("plain");
    expect(shown()).toEqual(["", other.toISOString()]);
  });

  test("a draft begun behind one that does is gone once it is emptied here", async () => {
    await show(<Calendar />);
    await click("march");
    await type("Checkup");
    await reopen("plain");
    await type("Checkup, typed on");
    await reopen("plain");
    expect(form().title).toBe("Checkup, typed on");
    await type("");
    expect(drafts()).toEqual([]);
  });
});

describe("a draft begun behind one button and saved behind another", () => {
  test.each(["a", "b"])("is not offered again, also where %s is pressed before the answer", async (next) => {
    await show(
      <Calendar more={{ a: { leftOn: march }, b: { leftOn: july } }}>
        <p>no date field</p>
      </Calendar>,
    );
    await click("a");
    await type("Checkup");
    await reopen("b");
    expect([form().title, nameOfDay(form().leftOn)]).toEqual(["Checkup", july.toISOString()]);
    const answer = await submitSlowly();
    await reopen(next);
    expect(form().title).toBe("");
    await act(async () => answer.resolve());
    await settle();
    expect(saved).toHaveLength(1);
    act(() => st.set({ calVisitModal: null } as never));
    await click(next);
    expect([form().title, drafts().length]).toEqual(["", 0]);
  });
});

describe("the same text typed into the next form while the first one saves", () => {
  test.each([
    ["a day somebody picked", "plain", other, null],
    ["a day the app sets for its button", "march", march, july],
  ])("keeps its draft when the answer comes, behind %s", async (_, first, firstDay, nextDay) => {
    //? A default that moves with the clock tells the two forms apart, whatever else is in them.
    tick = 0;
    await show(<Calendar />);
    await click(first);
    await pick(firstDay);
    await type("Checkup");
    const answer = await submitSlowly();
    await reopen("july");
    if (nextDay) await pick(nextDay);
    await type("Checkup");
    await act(async () => answer.resolve());
    await settle();
    expect([saved.length, drafts().length]).toEqual([1, 1]);
    await reopen("july");
    expect(form().title).toBe("Checkup");
  });
});

test("a text another tab kept under the same key outlives this one's save", async () => {
  await show(<Calendar />);
  await click("plain");
  await pick(other);
  await type("Checkup");
  const [key] = drafts();
  const record = JSON.parse(localStorage.getItem(key) as string) as { form: object };
  localStorage.setItem(key, JSON.stringify({ ...record, form: { ...record.form, title: "Of another tab" } }));
  const answer = await submitSlowly();
  await reopen("plain");
  await act(async () => answer.resolve());
  await settle();
  await reopen("plain");
  expect([saved.length, form().title]).toEqual([1, "Of another tab"]);
});

test("a text another tab kept under the same key outlives what happens to the form of this one", async () => {
  const kept = async (what: (day: Dayjs) => Promise<unknown>) => {
    localStorage.clear();
    await show(<Calendar />);
    await click("plain");
    const { day } = form();
    await pick(other);
    await type("Checkup");
    const [key] = drafts();
    const record = JSON.parse(localStorage.getItem(key) as string) as { savedAt: string; form: object };
    const savedAt = dayjs(record.savedAt).add(1, "second").toISOString();
    const another = JSON.stringify({ ...record, savedAt, form: { ...record.form, title: "Of another tab" } });
    localStorage.setItem(key, another);
    await what(day);
    await flush();
    return localStorage.getItem(key) === another;
  };
  const save = async () => (await submitSlowly()).resolve();
  const clear = async (day: Dayjs) => {
    await run("setTitleOnCalVisit", "");
    await pick(day);
  };
  expect([await kept(save), await kept(() => run("resetCalVisit")), await kept(clear)]).toEqual([true, true, true]);
});

test("the same text another tab kept behind another button outlives this one's save", async () => {
  tick = 0;
  await show(<Calendar />);
  await click("july");
  await type("Checkup");
  const [key] = drafts();
  const kept = localStorage.getItem(key) as string;
  await run("discardCalVisitFormDraft");
  await reopen("plain");
  await pick(other);
  await type("Checkup");
  localStorage.setItem(key, kept);
  const answer = await submitSlowly();
  await reopen("march");
  await act(async () => answer.resolve());
  await settle();
  expect([saved.length, localStorage.getItem(key)]).toEqual([1, kept]);
});

test("a form the app opens anew by itself right after a key leaves no draft", async () => {
  await show(<Calendar />);
  await click("plain");
  await run("setTitleOnCalVisit", "Checkup");
  await run("newCalVisit");
  await flush();
  expect(drafts()).toEqual([]);
});

describe("a whole record as a seed", () => {
  const source = () => new Full({ title: "Source", day: march, leftOn: july, at: march } as never) as object;
  //? What a server page's record is once it was handed to a client component.
  const crossed = () => JSON.parse(JSON.stringify(source())) as object;
  const open = async (seed: object) => {
    await show(
      <New slice={slice} draft={false} partial={seed as never}>
        <Shown />
      </New>,
    );
    await press();
  };

  test("names no dates, on a server page and in a client component", async () => {
    for (const seed of [source(), { ...source(), id: undefined }, crossed(), { ...crossed(), id: undefined }]) {
      await open(seed);
      expect([...shown(), nameOfDay(form().leftOn)]).toEqual(["Source", "blank", "null"]);
      expect(form().at.valueOf()).toBe(clock);
    }
  });

  test("names the one written beside it, in both", async () => {
    for (const day of [july, july.toDate()])
      for (const seed of [
        { ...source(), day },
        { ...crossed(), day },
      ]) {
        await open(seed);
        expect([...shown(), nameOfDay(form().leftOn)]).toEqual(["Source", july.toISOString(), "null"]);
      }
  });

  test("names the dates it holds once its stamps are taken out in a client component", async () => {
    const { createdAt, updatedAt, ...copy } = crossed() as { [key: string]: unknown };
    await open(copy);
    expect(shown()).toEqual(["Source", march.toISOString()]);
  });

  test("is no seed that names a stamp of its own", async () => {
    await open({ title: "Imported", day: march, createdAt: july });
    expect(shown()).toEqual(["Imported", march.toISOString()]);
  });
});

describe("a moment", () => {
  const momentsOf = async (partial: object) => {
    await show(
      <New slice={slice} draft={false} partial={partial}>
        <Shown />
      </New>,
    );
    const moments: number[] = [];
    for (const _ of [1, 2]) {
      await press();
      moments.push(form().at.valueOf());
      await cancel();
    }
    return moments;
  };

  test("of a default is that of the press, one named in the seed that of the page", async () => {
    const [first, second] = await momentsOf({});
    expect(second).toBeGreaterThan(first);
    expect(await momentsOf({ at: dayjs(500) })).toEqual([500, 500]);
  });

  test("written as a day alone is midnight in UTC", async () => {
    expect(await momentsOf({ at: "2026-03-15" })).toEqual([march.valueOf(), march.valueOf()]);
  });
});
