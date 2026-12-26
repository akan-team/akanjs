import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { act } from "react";
import { byRole, l, mount, pressKey, setTestEnv } from "./testHelpers.fixture";

let Clipboard: typeof import("./Clipboard").Clipboard;
let Copy: typeof import("./Copy").Copy;
let ObjectId: typeof import("./ObjectId").ObjectId;
let ShellState: typeof import("akanjs/client").ShellState;

beforeAll(async () => {
  setTestEnv("copytexttest");
  const { registerClientRuntime, ShellState: shellState } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);
  ShellState = shellState;
  ({ Clipboard } = await import("./Clipboard"));
  ({ Copy } = await import("./Copy"));
  ({ ObjectId } = await import("./ObjectId"));
});

const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
let selected: string[] = [];
let isAllowed = true;
const giveClipboard = (value: unknown) => Object.defineProperty(navigator, "clipboard", { configurable: true, value });
beforeEach(() => {
  selected = [];
  isAllowed = true;
  document.execCommand = mock(() => {
    if (isAllowed) selected.push(document.querySelector("textarea")?.value ?? "");
    return isAllowed;
  });
  ShellState.set({ messages: [] });
});
afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 5)));
const told = () => ShellState.get().messages.map(({ type, content }) => `${type} ${content}`);

test("on a plain-http address, where the browser has no clipboard, each copy button still copies", async () => {
  giveClipboard(undefined);
  const { container, unmount } = mount(
    <>
      <ObjectId id="6470b1c2d3e4f5a6b7c8d9e0" />
      <Clipboard text="abc" />
    </>,
  );
  for (const button of container.querySelectorAll("button")) {
    button.focus();
    act(() => button.click());
    await settle();
    expect(document.activeElement).toBe(button);
  }
  expect(selected).toEqual(["6470b1c2d3e4f5a6b7c8d9e0", "abc"]);
  expect(told()).toEqual([]);
  unmount();
});

test("says so when nothing could be copied, a refusal of the browser's included", async () => {
  giveClipboard({ writeText: () => Promise.reject(new Error("NotAllowedError")) });
  isAllowed = false;
  const { unmount } = mount(<Clipboard text="abc" />);
  act(() => byRole("button", "base.copy").click());
  await settle();
  expect(told()).toEqual(["error base.agentCopyFailed"]);
  unmount();
});

test("Copy around plain text or a plain box is a button for the keyboard, and one around a button is not another", async () => {
  const writeText = mock(async (_: string) => undefined);
  giveClipboard({ writeText });
  const { container, unmount } = mount(
    <>
      <Copy text="1">Copy the link</Copy>
      <Copy text="2">
        <span>Copy the code</span>
      </Copy>
      <Copy text="3">
        <button type="button">Copy it all</button>
      </Copy>
    </>,
  );
  for (const name of ["Copy the link", "Copy the code", "Copy it all"]) {
    pressKey(byRole("button", name), "Enter");
    await settle();
  }
  expect(writeText.mock.calls.map(([text]) => text)).toEqual(["1", "2", "3"]);
  expect(container.querySelector("button")?.hasAttribute("role")).toBe(false);
  unmount();
});
