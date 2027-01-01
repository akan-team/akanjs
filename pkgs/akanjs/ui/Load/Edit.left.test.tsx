import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import type { Screen } from "../../webkit/csrFrame.fixture";
import { idOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { slice, open, elapse, close } = {} as StackedUnits;
let Edit: typeof import("./Edit").default;
let EditModal: typeof import("../Model/EditModal").default;
beforeAll(async () => {
  ({ slice, open, elapse, close } = await stackedUnits());
  ({ default: Edit } = await import("./Edit"));
  ({ default: EditModal } = await import("../Model/EditModal"));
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

describe("a form page over a list that can open the same form in a dialog", () => {
  const recordOf = () => ({
    refName: "stackItem",
    stackItemObj: { id: idOf("shared"), title: "as saved", updatedAt: new Date("2026-12-31T00:00:00.000Z") },
    stackItemViewAt: new Date(),
  });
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
