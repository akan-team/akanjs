import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { type Dayjs, dayjs, Int } from "akanjs/base";
import { act, type ReactNode } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { allByRole, byRole, itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "resetItem";
const slice = { refName, sliceName: refName, argLength: 1 };
const itemId = "6ad7bb63f23a4492fe89855b";

interface Item {
  id: string | null;
  title: string;
  note: string;
  size: number | null;
  startsAt: Dayjs;
}
interface ItemState {
  resetItemForm: Item;
  resetItemModal: string | null;
  resetItemFormDraft: { key: string } | null;
  resetItemFormUploading: object;
}

let Model: typeof import("./index").Model;
let Load: typeof import("../Load/index").Load;
let Input: typeof import("../Input").Input;
let DraftStore: typeof import("akanjs/store").DraftStore;
let st: typeof import("akanjs/store").st;
let auth: typeof import("akanjs/client");
let makeStore: () => void;
let unmount: (() => void) | null = null;
const surface = { current: new AgenticSurface() };
const instance = { jwt: null as string | null };
const server = { answers: [] as (() => Promise<void>)[] };
const answered = async () => void (await server.answers.shift()?.());
let count = 0;
const create = mock(async (data: Item, policy?: { idempotencyKey: string }) => {
  await answered();
  count += 1;
  return new Full().set({ ...data, id: `${count}`.padStart(24, "0"), updatedAt: new Date() } as never);
});
const update = mock(async (id: string, data: Item) => {
  await answered();
  return new Full().set({ ...data, id, note: "by the server", updatedAt: new Date() } as never);
});
let Full: Awaited<ReturnType<typeof itemFixtureOf>>["Full"];

beforeAll(async () => {
  setTestEnv("resetform");
  const fixture = await itemFixtureOf(refName, (field) => ({
    note: field(String, { default: "as the model has it" }),
    size: field(Int).optional(),
    startsAt: field(Date, { default: () => dayjs() }),
  }));
  ({ Full } = fixture);
  auth = await import("akanjs/client");
  auth.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([[refName, ["latest"]]]),
      instance,
      setJwt: (jwt: string | null) => {
        instance.jwt = jwt || null;
      },
      createResetItem: create,
      updateResetItem: update,
    },
  } as never);
  makeStore = fixture.storeMaker({
    root: "resetFormRoot",
    calls: { createResetItem: create, updateResetItem: update } as never,
  });
  ({ st, DraftStore } = await import("akanjs/store"));
  ({ Model } = await import("./index"));
  ({ Load } = await import("../Load/index"));
  ({ Input } = await import("../Input"));
  await import("./EditModal");
});

beforeEach(() => {
  const claims = btoa(JSON.stringify({ self: { id: "ann" }, exp: Date.now() / 1000 + 3_600 }));
  auth.setAuth({ jwt: `h.${claims}.s` });
  makeStore();
  server.answers = [];
});
afterEach(async () => {
  unmount?.();
  unmount = null;
  await act(async () => undefined);
});

const state = () => st.get() as unknown as ItemState;
const Fields = () => {
  const { use, do: run } = st as unknown as {
    use: { resetItemForm: () => Item };
    do: Record<string, (value: unknown) => void>;
  };
  const form = use.resetItemForm();
  return (
    <>
      <Input aria-label="title" value={form.title} onChange={(title) => run.setTitleOnResetItem(title)} />
      <Input aria-label="note" value={form.note} onChange={(note) => run.setNoteOnResetItem(note)} />
      <Input.Number aria-label="size" value={form.size} onChange={(size) => run.setSizeOnResetItem(size)} />
    </>
  );
};
const show = async (node: ReactNode) => {
  unmount?.();
  surface.current = new AgenticSurface();
  ({ unmount } = await mountSuspense(<AgentProvider surface={surface.current}>{node}</AgentProvider>));
};
const showPage = async (edit: object, submit: object = {}) => {
  await show(
    <Load.Edit slice={slice} type="form" edit={edit as never} onSubmit="reset" {...submit}>
      <Fields />
    </Load.Edit>,
  );
  await waitFor(() => !!fieldOf("title"));
  await settled();
};
const recordOf = (title: string) => ({
  refName,
  resetItemObj: {
    id: itemId,
    title,
    note: "as stored",
    size: null,
    startsAt: dayjs("2026-12-31"),
    updatedAt: new Date(0),
  },
  resetItemViewAt: new Date(),
});
const fieldOf = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
const shown = () => ["title", "note"].map((name) => fieldOf(name)?.value ?? null);
const type = (name: string, text: string) =>
  act(async () => {
    const field = fieldOf(name);
    if (!field) throw new Error(`no ${name} to type in`);
    field.focus();
    const key = Object.keys(field).find((prop) => prop.startsWith("__reactProps$")) ?? "";
    const props = (field as unknown as Record<string, { onChange: (event: object) => void }>)[key];
    props.onChange({ target: { value: text }, currentTarget: { value: text } });
  });
/** Past the debounce of the submit check and of a draft. */
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 450))));
const buttonOf = () =>
  allByRole("button").find((button) => /base\.(create|update)Model/.test(button.textContent ?? ""));
const press = () =>
  act(async () => {
    buttonOf()?.focus();
    buttonOf()?.click();
  });
/** A button shows for a moment that it is done, and takes no press meanwhile. */
const rested = async () => {
  await waitFor(() => !buttonOf()?.hasAttribute("aria-busy"));
  await settled();
};
const held = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.answers.push(() => promise);
  return () => act(async () => resolve());
};
const draftOf = async () => {
  const key = state().resetItemFormDraft?.key;
  return key ? ((await DraftStore.read(key)) as unknown as { form: Item } | null) : undefined;
};

describe("a form that a page brings and a save resets", () => {
  test("is there again as the page brought it, and the next save makes a record of its own", async () => {
    await showPage({ title: "given" });
    const { startsAt } = state().resetItemForm;
    await type("title", "first");
    await type("note", "of the first");
    await settled();
    expect((await draftOf())?.form.title).toBe("first");
    await press();
    expect(shown()).toEqual(["given", "as the model has it"]);
    await rested();
    expect(state().resetItemForm.startsAt.valueOf()).toBeGreaterThan(startsAt.valueOf());
    expect(await draftOf()).toBeNull();
    await type("title", "second");
    await settled();
    expect((await draftOf())?.form.title).toBe("second");
    await press();
    await rested();
    expect(shown()).toEqual(["given", "as the model has it"]);
    expect(create.mock.calls.map(([{ title, note }]) => [title, note])).toEqual([
      ["first", "of the first"],
      ["second", "as the model has it"],
    ]);
    const keys = create.mock.calls.map(([, policy]) => policy?.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
    await showPage({ title: "given" });
    expect(shown()).toEqual(["given", "as the model has it"]);
  });

  test("makes one record of two that are alike for each press, and none for a press in between", async () => {
    await showPage({ title: "given" });
    const answer = held();
    await press();
    await press();
    await answer();
    await rested();
    await press();
    await rested();
    expect(create).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual(["given", "as the model has it"]);
  });

  test("holds a record as it was saved, and the next save tells what has changed since that", async () => {
    await showPage(recordOf("stored"));
    await type("title", "first");
    await settled();
    await press();
    expect(shown()).toEqual(["first", "by the server"]);
    await rested();
    expect(await draftOf()).toBeNull();
    await type("title", "second");
    await settled();
    expect((await draftOf())?.form.title).toBe("second");
    await press();
    await rested();
    expect(shown()).toEqual(["second", "by the server"]);
    expect(update.mock.calls.map((call) => (call as unknown[])[2])).toEqual([
      { changed: ["title"] },
      { changed: ["title"] },
    ]);
  });

  for (const [what, edit] of [
    ["a new form", { title: "given" }],
    ["a record", recordOf("stored")],
  ] as const) {
    test(`keeps what was typed in ${what} where the save fails`, async () => {
      await showPage(edit);
      await type("title", "typed");
      await settled();
      server.answers.push(() => Promise.reject(new Error("base.error.forbidden")));
      await press();
      await rested();
      expect(shown()[0]).toBe("typed");
      expect((await draftOf())?.form.title).toBe("typed");
    });

    test(`keeps in ${what} what is typed while the save is under way, and the field under the person's hands`, async () => {
      await showPage(edit);
      await type("title", "saved");
      await settled();
      const answer = held();
      await press();
      await type("note", "typed on");
      const field = fieldOf("note");
      await answer();
      expect(shown()).toEqual([what === "a record" ? "saved" : "given", "typed on"]);
      expect(document.activeElement).toBe(field);
      await settled();
      expect((await draftOf())?.form.note).toBe("typed on");
    });

    test(`leaves the focus on the button that saved ${what}, and its fields without marks of the last one`, async () => {
      await showPage("title" in edit ? {} : edit);
      await type("title", "typed");
      await type("size", "1x");
      await settled();
      const button = buttonOf();
      await press();
      await rested();
      expect(fieldOf("size")?.value).toBe("");
      expect(buttonOf()).toBe(button as HTMLElement);
      expect(document.activeElement).toBe(button as HTMLElement);
      expect(button?.hasAttribute("disabled")).toBe(false);
    });
  }

  test("has nothing to save on a second press of a button that keeps the focus", async () => {
    await showPage({});
    await type("title", "typed");
    await settled();
    await press();
    await rested();
    expect(buttonOf()?.getAttribute("aria-disabled")).toBe("true");
    await press();
    await rested();
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => buttonOf()?.blur());
    expect(buttonOf()?.hasAttribute("disabled")).toBe(true);
  });

  for (const [what, onSubmit, attributes] of [
    ["an ordinary form", () => undefined, ["", null]],
    ["a form that a save brings again", "reset", [null, "true"]],
  ] as const)
    test(`has the button of ${what} ${attributes[1] ? "only marked as off" : "off"} where it is blocked under the focus`, async () => {
      await showPage({}, { onSubmit });
      await type("title", "typed");
      await settled();
      const button = buttonOf();
      await act(async () => button?.focus());
      await act(async () => void (st.do as unknown as Record<string, (title: string) => void>).setTitleOnResetItem(""));
      await settled();
      expect(["disabled", "aria-disabled"].map((name) => button?.getAttribute(name))).toEqual([...attributes]);
    });

  test("is saved and brought again for an assistant too", async () => {
    await showPage({ title: "given" });
    await act(async () => void (await surface.current.call("submitResetItem", {})));
    await rested();
    expect(shown()).toEqual(["given", "as the model has it"]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  test("is left to an app that fills it again itself", async () => {
    const fill = () =>
      (st.do as unknown as { newResetItem: (partial: object) => void }).newResetItem({ title: "next" });
    await showPage({ title: "given" }, { submitOption: { onSuccess: fill } });
    await press();
    await rested();
    expect(shown()[0]).toBe("next");
  });
});

describe("a reset of any other form", () => {
  const dialogs = () => allByRole("dialog").length;

  test("closes a dialog somebody opened", async () => {
    await show(
      <>
        <Model.NewWrapper slice={slice} partial={{ title: "asked" }}>
          <button type="button">new</button>
        </Model.NewWrapper>
        <Model.EditModal slice={slice} onSubmit="reset">
          <Fields />
        </Model.EditModal>
      </>,
    );
    await waitFor(() => allByRole("button").length === 1);
    await act(async () => byRole("button", "new").click());
    await waitFor(() => dialogs() === 1);
    await settled();
    await press();
    await waitFor(() => dialogs() === 0);
    expect(create).toHaveBeenCalledTimes(1);
    expect(state().resetItemModal).toBeNull();
  });

  for (const how of ["saved", "cancelled"])
    test(`closes the dialog that a page brings, once it is ${how}`, async () => {
      await show(
        <Load.Edit slice={slice} edit={{ title: "given" } as never} onSubmit="reset" onCancel="reset">
          <Fields />
        </Load.Edit>,
      );
      await waitFor(() => dialogs() === 1);
      await settled();
      if (how === "saved") await press();
      else await act(async () => void (await surface.current.call("cancelEditOfResetItem", {})));
      await waitFor(() => dialogs() === 0);
      expect(state().resetItemModal).toBeNull();
    });
});

describe("a dialog that a page brings and somebody closed", () => {
  const tokenOf = (id: string) => `h.${btoa(JSON.stringify({ self: { id }, exp: Date.now() / 1000 + 3_600 }))}.s`;
  for (const next of ["eve", null])
    test(`does not come up by itself as ${next ? "the next person signs in" : "they sign out"}`, async () => {
      await show(
        <Load.Edit slice={slice} edit={{ title: "given" } as never}>
          <Fields />
        </Load.Edit>,
      );
      const dialogs = () => allByRole("dialog").length;
      await waitFor(() => dialogs() === 1);
      await type("title", "of ann");
      await act(async () => void (await surface.current.call("cancelEditOfResetItem", {})));
      await waitFor(() => dialogs() === 0);
      await settled();
      await act(async () => void (next ? auth.setAuth({ jwt: tokenOf(next) }) : auth.resetAuth()));
      await settled();
      expect(state().resetItemModal).toBeNull();
      expect(dialogs()).toBe(0);
    });
});
