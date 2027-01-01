import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import type { Screen } from "../../webkit/csrFrame.fixture";
import { idOf, jwtOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { slice, open, elapse, close } = {} as StackedUnits;
let Edit: typeof import("./Edit").default;
let EditModal: typeof import("../Model/EditModal").default;
let New: typeof import("../Model/New").default;
let View: typeof import("./View").default;
beforeAll(async () => {
  ({ slice, open, elapse, close } = await stackedUnits());
  ({ default: Edit } = await import("./Edit"));
  ({ default: EditModal } = await import("../Model/EditModal"));
  ({ default: New } = await import("../Model/New"));
  ({ default: View } = await import("./View"));
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

const sliceMeta = { refName: "stackItem", sliceName: "stackItem", argLength: 1 };
const Title = () => (slice as unknown as { use: { stackItemForm: () => { title: string } } }).use.stackItemForm().title;
const pageOf = (segment: string, draw: Screen["draw"]): Screen => ({
  segment,
  draw,
  config: { transition: "stack", cache: false },
});
const openList = async (id: string | undefined, edit: () => object) => {
  const app = open("/list", [
    pageOf("list", async () => (
      <main data-page="list">
        <EditModal slice={sliceMeta} id={id} draft={false}>
          <p data-field="dialog">
            <Title />
          </p>
        </EditModal>
      </main>
    )),
    pageOf("form", async () => (
      <main data-page="form">
        <Edit slice={sliceMeta} type="form" edit={edit() as never} draft={false} renderSubmit={false}>
          <p data-field="page">
            <Title />
          </p>
        </Edit>
      </main>
    )),
    pageOf("next", async () => <main data-page="next">next</main>),
    pageOf("last", async () => <main data-page="last">last</main>),
  ]);
  await elapse(1_000);
  return app;
};
const shown = () => ({
  dialog: !!document.querySelector('[role="dialog"]'),
  page: document.querySelector('[data-page="form"] [data-field="page"]')?.textContent ?? null,
});
const type = (title: string) => act(async () => slice.do.setTitleOnStackItem(title));

const recordOf = () => ({
  refName: "stackItem",
  stackItemObj: { id: idOf("shared"), title: "as saved", updatedAt: new Date("2026-12-31T00:00:00.000Z") },
  stackItemViewAt: new Date(),
});

describe("a form page over a list that can open the same form in a dialog", () => {
  for (const [what, id, edit] of [
    ["a new form", undefined, () => ({ title: "as saved" })],
    ["a record", idOf("shared"), recordOf],
  ] as const)
    test(`${what} opens no dialog, neither beside the page nor after it, and opens again the next time`, async () => {
      const app = await openList(id, edit);
      for (const turn of [1, 2, 3]) {
        await app.push(`/form?turn=${turn}`);
        await elapse(1_500);
        expect(shown()).toEqual({ dialog: false, page: "as saved" });
        await app.push(`/list?turn=${turn}`);
        await elapse(1_500);
        expect(shown().dialog).toBe(false);
      }
    });

  test("what was typed is still in the form of a page that comes back from under another", async () => {
    const app = await openList(undefined, () => ({ title: "as saved" }));
    await app.push("/form");
    await elapse(1_500);
    await type("typed");
    for (const href of ["/next", "/last"]) {
      await app.push(href);
      await elapse(1_500);
    }
    for (const _ of ["/next", "/form"]) {
      await app.back();
      await elapse(1_500);
    }
    expect(shown()).toEqual({ dialog: false, page: "typed" });
  });
});

describe("a form page under another page of an app", () => {
  const formOf = (segment: string, title: string) =>
    pageOf(segment, async () => (
      <main data-page={segment}>
        <Edit slice={sliceMeta} type="form" edit={{ title } as never} renderSubmit={false}>
          <p data-field="page">
            <Title />
          </p>
        </Edit>
      </main>
    ));
  const openForm = async (words: string | null = "typed") => {
    localStorage.clear();
    const app = open("/form", [
      formOf("form", "first"),
      formOf("other", "second"),
      pageOf("detail", async () => (
        <main data-page="detail">
          <View view={recordOf() as never} renderView={(item: { title: string }) => item.title} />
        </main>
      )),
      pageOf("list", async () => (
        <main data-page="list">
          <New slice={sliceMeta} partial={{ title: "asked" }} trigger={<button type="button">new</button>}>
            <p data-field="dialog">
              <Title />
            </p>
          </New>
        </main>
      )),
    ]);
    await elapse(1_500);
    if (words) await type(words);
    await elapse(1_000);
    return app;
  };

  test("leaves the button of a list over it to open a dialog, and has its own form back after that", async () => {
    const app = await openForm();
    await app.push("/list");
    await elapse(1_500);
    expect(shown().dialog).toBe(false);
    await app.pressIn("list", "new");
    await elapse(1_000);
    expect(document.querySelector('[role="dialog"] [data-field="dialog"]')?.textContent).toBe("asked");
    await act(async () => slice.do.setStackItemModal(null));
    await elapse(1_000);
    await app.back();
    await elapse(1_500);
    expect(shown()).toEqual({ dialog: false, page: "typed" });
  });

  test("has its own form back after a page with another one", async () => {
    const app = await openForm();
    await app.push("/other");
    await elapse(1_500);
    expect(document.querySelector('[data-page="other"] [data-field="page"]')?.textContent).toBe("second");
    await app.back();
    await elapse(1_500);
    expect(shown()).toEqual({ dialog: false, page: "typed" });
  });

  test("has what was typed in it and in the next step of it, with no draft kept either", async () => {
    const app = open("/form", [
      pageOf("form", async () => (
        <main data-page="form">
          <Edit slice={sliceMeta} type="form" edit={{ title: "first" } as never} draft={false} renderSubmit={false}>
            <p data-field="page">
              <Title />
            </p>
          </Edit>
        </main>
      )),
      pageOf("step", async () => (
        <main data-page="step">
          <EditModal slice={sliceMeta} type="form" draft={false} renderSubmit={false}>
            <p data-field="step">
              <Title />
            </p>
          </EditModal>
        </main>
      )),
    ]);
    await elapse(1_500);
    await type("typed");
    await app.push("/step");
    await elapse(1_500);
    expect(document.querySelector('[data-field="step"]')?.textContent).toBe("typed");
    await type("typed on");
    await app.back();
    await elapse(1_500);
    expect(shown()).toEqual({ dialog: false, page: "typed on" });
  });

  for (const [what, ...hrefs] of [
    ["a list", "/list"],
    ["the form of another page", "/other"],
    ["the detail page of a record", "/detail"],
    ["two pages", "/other", "/list"],
    ["a list and a form", "/list", "/other"],
  ] as const)
    test(`stays closed as its person closed it, with ${what} over it`, async () => {
      const app = await openForm();
      await act(async () => slice.do.resetStackItem());
      for (const href of hrefs) {
        await app.push(href);
        await elapse(1_500);
      }
      for (const _ of hrefs) {
        await app.back();
        await elapse(1_500);
      }
      expect(shown()).toEqual({ dialog: false, page: null });
    });

  for (const under of ["other", "detail"])
    test(`is there for who signs in on it, and on the page before it, a ${under} page`, async () => {
      const { setAuth, resetAuth } = await import("akanjs/client");
      const app = await openForm(null);
      await app.push(`/${under}`);
      await elapse(1_500);
      await act(async () => void setAuth({ jwt: jwtOf("ann") }));
      await elapse(1_500);
      await app.push("/form?turn=2");
      await elapse(1_500);
      expect(shown()).toEqual({ dialog: false, page: "first" });
      await act(async () => void setAuth({ jwt: jwtOf("bob") }));
      await elapse(1_500);
      expect(shown()).toEqual({ dialog: false, page: "first" });
      await act(async () => void resetAuth());
    });
});
