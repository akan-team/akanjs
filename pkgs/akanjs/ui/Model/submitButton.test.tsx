import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { interpolateTranslation, type TextData } from "akanjs/common";
import { act, type ReactNode, startTransition, use, useState } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { allByRole, byRole, itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "buttonItem";
const slice = { refName, sliceName: refName, argLength: 1 };
const texts: Record<string, Record<string, string>> = {
  en: { "base.createModel": "Create {model}", "buttonItem.modelName": "item" },
  de: { "base.createModel": "{model} anlegen", "buttonItem.modelName": "Ding" },
};
const page = { lang: "en" };

let EditModal: typeof import("./EditModal").default;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let unmount: (() => void) | null = null;
const create = mock(async (data: object) => data);

beforeAll(async () => {
  setTestEnv("submitbuttontest");
  const { Full, storeMaker } = await itemFixtureOf(refName);
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => {
      const { lang } = page;
      const say = (key: string, data?: TextData) => interpolateTranslation(texts[lang]?.[key] ?? key, data, lang);
      return { path: "/", lang, l: Object.assign(say, { ...l, _: say }) };
    },
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
  } as never);
  create.mockImplementation(async (data) => new Full().set({ ...data, id: "6ad7bb63f23a4492fe89855b" } as never));
  makeStore = storeMaker({ root: "submitButtonRoot", calls: { createButtonItem: create } });
  ({ st } = await import("akanjs/store"));
  ({ default: EditModal } = await import("./EditModal"));
});

beforeEach(() => {
  page.lang = "en";
  makeStore();
});
afterEach(() => {
  unmount?.();
  unmount = null;
});

const show = async <Props extends object>(first: Props, draw: (props: Props) => ReactNode) => {
  let give: (props: Props) => void = () => undefined;
  const Host = () => {
    const [props, setProps] = useState(first);
    give = setProps;
    return draw(props);
  };
  ({ unmount } = await mountSuspense(
    <AgentProvider surface={new AgenticSurface()}>
      <Host />
    </AgentProvider>,
  ));
  await waitFor(() => !!buttonOf());
  return (props: Props, start = (run: () => void) => run()) => act(async () => start(() => give(props)));
};
const buttonOf = () => allByRole("button").at(-1);
/** And waits until the button takes the form as it is then. */
const typeTitle = async (title: string) => {
  await act(async () => {
    (st.do as unknown as { setTitleOnButtonItem: (title: string) => void }).setTitleOnButtonItem(title);
  });
  await waitFor(() => !buttonOf()?.hasAttribute("disabled"));
};
const seed = { title: "given" } as never;
const form = (props: object) => (
  <EditModal slice={slice} type="form" edit={seed} draft={false} {...props}>
    <div>fields</div>
  </EditModal>
);

describe("the save button of a form that stays open", () => {
  test("is in the language the page turned to", async () => {
    const turn = await show({}, form);
    expect(buttonOf()?.textContent).toBe("Create item");
    page.lang = "de";
    await turn({});
    expect(buttonOf()?.textContent).toBe("Ding anlegen");
  });

  test("shows the text it is given last, on the same button", async () => {
    const turn = await show({ submitText: "Sign up" }, form);
    const button = buttonOf();
    await turn({ submitText: "Anmelden" });
    expect(buttonOf()?.textContent).toBe("Anmelden");
    expect(buttonOf()).toBe(button as HTMLElement);
  });

  test("does after a save what its page asks for by then", async () => {
    const told: string[] = [];
    const turn = await show({ onSubmit: () => void told.push("first") }, form);
    await turn({ onSubmit: () => void told.push("last") });
    await typeTitle("typed");
    await act(async () => buttonOf()?.click());
    await waitFor(() => told.length > 0);
    expect(told).toEqual(["last"]);
  });

  test("keeps to what its page asked for at the press while the answer is on its way", async () => {
    const told: string[] = [];
    const turn = await show({ onSubmit: () => void told.push("at the press") }, form);
    const answer = Promise.withResolvers<object>();
    create.mockImplementationOnce(() => answer.promise);
    await typeTitle("typed");
    await act(async () => buttonOf()?.click());
    await turn({ onSubmit: () => void told.push("since") });
    await act(async () => answer.resolve({ id: "6ad7bb63f23a4492fe89855b" }));
    await waitFor(() => told.length > 0);
    expect(told).toEqual(["at the press"]);
  });

  test("stays with the page on screen while the next one is still being loaded", async () => {
    const told: string[] = [];
    const late = Promise.withResolvers<string>();
    const Loaded = ({ of }: { of: string }) => <p>{of === "next" ? use(late.promise) : of}</p>;
    const turn = await show({ of: "this" }, ({ of }) => (
      <>
        {form({ submitText: of, onSubmit: () => void told.push(of) })}
        <Loaded of={of} />
      </>
    ));
    await turn({ of: "next" }, startTransition);
    await typeTitle("typed");
    expect(buttonOf()?.textContent).toBe("this");
    await act(async () => buttonOf()?.click());
    await waitFor(() => told.length > 0);
    expect(told).toEqual(["this"]);
    await act(async () => late.resolve("next"));
    expect(document.querySelector("p")?.textContent).toBe("next");
  });

  test("closes the form as its page asks for by then", async () => {
    const told: string[] = [];
    const turn = await show({ type: "modal", onCancel: () => void told.push("first") }, form);
    await turn({ type: "modal", onCancel: () => void told.push("last") });
    act(() => byRole("button", "base.close").click());
    expect(told).toEqual(["last"]);
  });

  test("is drawn by the function it is given last", async () => {
    const turn = await show({ renderSubmit: () => <button type="button">one</button> }, form);
    await turn({ renderSubmit: () => <button type="button">two</button> });
    expect(buttonOf()?.textContent).toBe("two");
  });

  for (const type of ["form", "modal"])
    test(`is the app's own, none or the usual one as the page of a ${type} turns from one to another`, async () => {
      const own = () => <button type="button">own</button>;
      const turn = await show<{ type: string; renderSubmit?: boolean | (() => ReactNode) }>({ type }, form);
      const drawn: (string | null)[] = [];
      for (const renderSubmit of [own, false, own, undefined, false, true]) {
        await turn({ type, renderSubmit });
        drawn.push(buttonOf()?.textContent || null);
      }
      expect(drawn).toEqual(["own", null, "own", "Create item", null, "Create item"]);
    });
});
