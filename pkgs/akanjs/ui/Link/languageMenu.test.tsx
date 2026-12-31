import "../../test/registerDom";
import { beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { mount, setTestEnv, waitFor } from "../testHelpers.fixture";

let Lang: typeof import("./Action").Lang;
let DefaultDropdown: typeof import("../Dropdown").DefaultDropdown;
const moves: string[] = [];

beforeAll(async () => {
  setTestEnv("languagemenutest");
  const { router } = await import("akanjs/client");
  router.init({
    type: "csr",
    lang: "en",
    router: {
      push: (href) => void moves.push(`push ${href}`),
      replace: (href) => void moves.push(`replace ${href}`),
      back: () => void moves.push("back"),
      refresh: () => undefined,
      canGoBack: () => true,
    },
  });
  ({ Lang } = await import("./Action"));
  ({ DefaultDropdown } = await import("../Dropdown"));
});

const pressEnter = (target: Element) =>
  act(() => {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    if (target.dispatchEvent(event) && target instanceof HTMLButtonElement) target.click();
  });

const openMenu = () => {
  const { container, unmount } = mount(
    <DefaultDropdown
      value="Language"
      content={
        <li>
          <Lang lang="ko">한국어</Lang>
        </li>
      }
    />,
  );
  const menu = [...document.querySelectorAll("ul")].at(-1);
  const item = menu?.querySelector("li")?.firstElementChild;
  if (!menu || !item) throw new Error("the menu did not render");
  act(() => container.querySelector("button")?.click());
  expect(menu.hidden).toBe(false);
  return { menu, item, unmount };
};

test("a menu closes on its language link, pressed by a pointer or by a key", async () => {
  for (const press of [(item: Element) => act(() => (item as HTMLElement).click()), pressEnter]) {
    moves.length = 0;
    const { menu, item, unmount } = openMenu();
    press(item);
    await waitFor(() => moves.length > 0);
    expect({ moves: moves.length, closed: menu.hidden }).toEqual({ moves: 1, closed: true });
    unmount();
  }
});

test("what an app hangs on the click around a language link hears the key too", () => {
  const heard: string[] = [];
  const { container, unmount } = mount(
    <ul onClick={() => void heard.push("chosen")}>
      <Lang lang="ko">한국어</Lang>
    </ul>,
  );
  const item = container.querySelector("ul")?.firstElementChild;
  if (!item) throw new Error("the link did not render");
  pressEnter(item);
  expect(heard).toEqual(["chosen"]);
  unmount();
});
