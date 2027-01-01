import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, nameOf, pressKey, setTestEnv, waitFor } from "../testHelpers.fixture";

let ViewEditModal: typeof import("./ViewEditModal").default;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let Full: Awaited<ReturnType<typeof itemFixtureOf<"viewEditTestItem">>>["Full"];
const runtimeFetch: Record<string, unknown> = { sortKeyMap: new Map([["viewEditTestItem", ["latest"]]]) };

const slice = { refName: "viewEditTestItem", sliceName: "viewEditTestItem", argLength: 1 };

beforeAll(async () => {
  setTestEnv("vieweditmodaltest");
  const fixture = await itemFixtureOf("viewEditTestItem");
  Full = fixture.Full;
  const { registerClientRuntime } = await import("akanjs/client");
  ({ st } = await import("akanjs/store"));
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: runtimeFetch } as never);
  const calls = { viewEditTestItem: mock(async (id: string) => new Full({ id, title: "Ada" })) };
  makeStore = fixture.storeMaker({ root: "viewEditModalRoot", calls });
  ({ default: ViewEditModal } = await import("./ViewEditModal"));
});

const openView = async (surface = new AgenticSurface()) => {
  makeStore();
  st.set({
    viewEditTestItem: new Full({ id: "aaaaaaaaaaaaaaaaaaaaaa01", title: "Ada" }),
    viewEditTestItemModal: "view",
    viewEditTestItemLoading: false,
  } as never);
  const mounted = await mountSuspense(
    <AgentProvider surface={surface}>
      <ViewEditModal
        slice={slice}
        renderView={(model: { title: string }) => <div>{model.title}</div>}
        renderTemplate={() => <div>form</div>}
      />
    </AgentProvider>,
  );
  await waitFor(() => document.body.textContent?.includes("Ada") ?? false);
  return mounted;
};
const editButton = () => document.body.querySelector('[data-akan-action="editViewEditTestItem"]');
const menuButton = () => document.body.querySelector("[role=dialog] button[aria-haspopup]");

describe("Model.ViewEditModal", () => {
  test("offers edit and the remove menu when the slice serves both verbs", async () => {
    runtimeFetch.updateViewEditTestItem = async () => null;
    runtimeFetch.removeViewEditTestItem = async () => null;
    const { unmount } = await openView();
    expect(document.body.textContent).toContain("Ada");
    expect(editButton()).not.toBeNull();
    expect(menuButton()).not.toBeNull();
    unmount();
  });

  test("wraps the words of its footer's button, so large text is not cut at the window's edge", async () => {
    runtimeFetch.updateViewEditTestItem = async () => null;
    const { unmount } = await openView();
    const classes = [...(editButton()?.classList ?? [])].filter((name) => name.startsWith("whitespace-"));
    expect(classes).toEqual(["whitespace-normal"]);
    unmount();
  });

  test("says what its window and its menu are to a screen reader, without a renderTitle too", async () => {
    runtimeFetch.removeViewEditTestItem = async () => null;
    const { unmount } = await openView();
    expect(document.body.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe("View Edit Test Item");
    expect(menuButton()?.getAttribute("aria-label")).toBe("base.more");
    unmount();
  });

  test("turned into the form by a key, it leaves the focus on the button that saves it", async () => {
    runtimeFetch.updateViewEditTestItem = async () => null;
    const { unmount } = await openView();
    await act(async () => pressKey(editButton() as HTMLElement, "Enter"));
    await waitFor(() => !editButton());
    expect(nameOf(document.activeElement ?? document.body)).toBe("base.save");
    unmount();
  });

  test("leaves out edit and the remove menu when the slice's guards close them", async () => {
    delete runtimeFetch.updateViewEditTestItem;
    delete runtimeFetch.removeViewEditTestItem;
    const { unmount } = await openView();
    expect(document.body.textContent).toContain("Ada");
    expect(editButton()).toBeNull();
    expect(menuButton()).toBeNull();
    unmount();
  });

  test("lets an agent close the view whether or not the slice serves update", async () => {
    for (const servesUpdate of [true, false]) {
      if (servesUpdate) runtimeFetch.updateViewEditTestItem = async () => null;
      else delete runtimeFetch.updateViewEditTestItem;
      const surface = new AgenticSurface();
      const { unmount } = await openView(surface);
      const names = () => surface.snapshot().tools.map((tool) => tool.name);
      await waitFor(() => names().includes("closeViewOfViewEditTestItem"));
      expect(names()).toContain("closeViewOfViewEditTestItem");

      await act(async () => {
        await surface.call("closeViewOfViewEditTestItem", {});
      });
      await waitFor(() => !document.body.textContent?.includes("Ada"));
      expect(document.body.textContent).not.toContain("Ada");
      expect(names()).not.toContain("closeViewOfViewEditTestItem");
      unmount();
    }
  });
});
