import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";
import type { ReactElement, ReactNode } from "react";

type Leaf = (() => null) & { leaf: true };
interface Shown {
  type: unknown;
  props: { children?: ReactNode; value?: string; disabled?: boolean; [key: string]: unknown };
}

const leafOf = (): Leaf => Object.assign(() => null, { leaf: true as const });
const icons = { edit: leafOf(), save: leafOf(), cancel: leafOf() };
const TextInput = Object.assign(leafOf(), { Password: leafOf(), Checkbox: leafOf() });

//? A workspace installs no DOM for its tests, so the state of the one screen shown lives here, in the order of its hooks.
const states: unknown[] = [];
let hookIdx = 0;
const useState = (initial: unknown) => {
  const at = hookIdx++;
  if (!(at in states)) states[at] = typeof initial === "function" ? (initial as () => unknown)() : initial;
  return [states[at], (next: unknown) => (states[at] = typeof next === "function" ? next(states[at]) : next)];
};
const useEffect = (effect: () => void) => {
  const at = hookIdx++;
  if (at in states) return;
  states[at] = true;
  effect();
};

const shownIn = (node: ReactNode): Shown[] => {
  if (Array.isArray(node)) return node.flatMap(shownIn);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const { type, props } = node as ReactElement<Shown["props"]>;
  if (typeof type === "function" && !("leaf" in type)) return shownIn((type as (props: unknown) => ReactNode)(props));
  return [{ type, props }, ...shownIn(props.children)];
};

const passkeysOfUser = mock(async (_userId: string) => ({ count: 0 }));
let UserUtil: typeof import("./User.Util");
let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;

configureTestEnv();

beforeAll(async () => {
  const [react, ui, ai] = await Promise.all([import("react"), import("akanjs/ui"), import("react-icons/ai")]);
  mock.module("react", () => ({ ...react, useState, useEffect }));
  mock.module("akanjs/ui", () => ({ ...ui, Input: TextInput }));
  mock.module("react-icons/ai", () => ({
    ...ai,
    AiOutlineEdit: icons.edit,
    AiOutlineSave: icons.save,
    AiOutlineClose: icons.cancel,
  }));
  ({ st } = await import("../st"));
  ({ fetch } = await import("../useClient"));
  Object.assign(fetch, { passkeyInsightInUser: passkeysOfUser });
  const l = Object.assign((key: string) => key, { _: (key: string) => key });
  const tool: unknown = new Proxy(() => undefined, { get: () => tool, apply: () => tool });
  const use = { passkeyNumOfUser: () => st.get().passkeyNumOfUser, user: () => st.get().user };
  const toast = (type: "loading" | "success") => (content: string, option: { key: string }) =>
    void st.do.showMessage({ type, content, ...option });
  const msg = { loading: toast("loading"), success: toast("success") };
  const client = { cnst: {}, fetch, msg, Err, usePage: () => ({ l, lang: "en" }), st: { do: st.do, tool, use } };
  mock.module("@libs/shared/client", () => client);
  mock.module("@libs/util/client", () => client);
  UserUtil = await import("./User.Util");
  st.set({ user: { id: "u1" } as never });
});

afterEach(() => {
  states.length = 0;
  st.set({ messages: [] });
});

const screenOf = (node: ReactNode) => {
  const shown = () => {
    hookIdx = 0;
    return shownIn(node);
  };
  const input = () => {
    const found = shown().find(({ type }) => type === TextInput || type === TextInput.Password);
    if (!found) throw new Error("no input");
    return found.props;
  };
  const button = (icon: Leaf) =>
    shown().find(({ type, props }) => type === "button" && (props.children as ReactElement).type === icon)?.props;
  const press = (icon: Leaf) => {
    const pressed = button(icon);
    if (!pressed || pressed.disabled) throw new Error("nothing to press");
    return (pressed.onClick as () => unknown)();
  };
  const type = (value: string) => {
    if (input().disabled) throw new Error("the field is closed");
    (input().onChange as (value: string) => void)(value);
  };
  const says = (text: string) => shown().some(({ props }) => props.children === text);
  const box = () => shown().find(({ type }) => type === TextInput.Checkbox)?.props;
  const tick = (on: boolean) => {
    const found = box();
    if (!found || found.disabled) throw new Error("no box to tick");
    (found.onChange as (on: boolean) => void)(on);
  };
  return { input, button, press, type, says, box, tick };
};

const refused = "user.error.accountIdAlreadyExists";
const refuse = async () => {
  throw new Err(refused);
};
const editors = [
  {
    name: "SetAccountIdByAdmin",
    action: "setAccountIdByAdmin",
    typed: "new@example.com",
    show: () => <UserUtil.SetAccountIdByAdmin accountId="old@example.com" />,
    before: "old@example.com",
    after: "new@example.com",
  },
  {
    name: "SetPasswordByAdmin",
    action: "setPasswordByAdmin",
    typed: "long-enough",
    show: () => <UserUtil.SetPasswordByAdmin />,
    before: "",
    after: "",
  },
  {
    name: "SetPhoneByAdmin",
    action: "setPhoneByAdmin",
    typed: "010-1234-5678",
    show: () => <UserUtil.SetPhoneByAdmin phone="010-0000-0000" />,
    before: "010-0000-0000",
    after: "010-1234-5678",
  },
] as const;

for (const { name, action, typed, show, before, after } of editors)
  describe(`User.Util.${name}`, () => {
    const answerWith = (answer: () => Promise<unknown>) => {
      const asked = mock(answer);
      Object.assign(fetch, { [action]: asked });
      return asked;
    };

    test("a refused save leaves the field open with what was typed, says why, and can be tried again", async () => {
      answerWith(refuse);
      const screen = screenOf(show());
      screen.press(icons.edit);
      screen.type(typed);
      await Promise.resolve(screen.press(icons.save)).catch(() => undefined);

      expect(screen.input()).toMatchObject({ value: typed, disabled: false });
      expect(screen.button(icons.cancel)?.disabled).toBe(false);
      expect(st.get().messages).toMatchObject([{ type: "error", content: refused }]);

      const asked = answerWith(async () => true);
      await screen.press(icons.save);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(screen.input()).toMatchObject({ value: after, disabled: true });
      expect(st.get().messages).toMatchObject([{ type: "success" }]);
    });

    test("Enter saves as the button does, and waits for the answer", async () => {
      let answer: (error: Error) => void = () => undefined;
      const asked = answerWith(() => new Promise((_, reject) => (answer = reject)));
      const screen = screenOf(show());
      screen.press(icons.edit);
      screen.type(typed);
      const saving = Promise.resolve((screen.input().onPressEnter as () => unknown)()).catch(() => undefined);
      expect(screen.input()).toMatchObject({ value: typed, disabled: true });
      expect([screen.button(icons.save)?.disabled, screen.button(icons.cancel)?.disabled]).toEqual([true, true]);

      answer(new Err(refused));
      await saving;
      expect(asked).toHaveBeenCalledTimes(1);
      expect(screen.input()).toMatchObject({ value: typed, disabled: false });
    });

    test("a cancelled edit goes back to what is saved", async () => {
      answerWith(async () => true);
      const screen = screenOf(show());
      screen.press(icons.edit);
      screen.type(typed);
      screen.press(icons.cancel);
      expect(screen.input()).toMatchObject({ value: before, disabled: true });

      screen.press(icons.edit);
      screen.type(typed);
      await screen.press(icons.save);
      screen.press(icons.edit);
      screen.press(icons.cancel);
      expect(screen.input().value).toBe(after);
    });
  });

test("an account with no phone number yet opens an empty field, which cannot be saved", () => {
  const screen = screenOf(<UserUtil.SetPhoneByAdmin phone={null} />);
  screen.press(icons.edit);
  expect(screen.input().value).toBe("");
  expect(screen.button(icons.save)?.disabled).toBe(true);
});

describe("the console before it moves an account", () => {
  const note = "passkey.removedByMove";
  const openEditor = async (node: ReactNode, count: number) => {
    passkeysOfUser.mockImplementation(async () => ({ count }));
    const screen = screenOf(node);
    expect(screen.says(note)).toBe(false);
    screen.press(icons.edit);
    screen.input();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return screen;
  };

  //? Both fields are secret, so a console is never given what the account has and shows neither.
  test("says that the member's passkeys go, for the address and for the number", async () => {
    for (const node of [
      <UserUtil.SetAccountIdByAdmin key="address" accountId={null} />,
      <UserUtil.SetPhoneByAdmin key="number" phone={null} />,
    ]) {
      states.length = 0;
      expect((await openEditor(node, 2)).says(note)).toBe(true);
      expect(passkeysOfUser).toHaveBeenLastCalledWith("u1");
    }
  });

  test("asks whether the account goes to another person, afresh at each edit, and says so to the server", async () => {
    const moved = mock(async (..._args: unknown[]) => true);
    Object.assign(fetch, { setAccountIdByAdmin: moved, setPhoneByAdmin: moved });
    for (const [node, [typed, other]] of [
      [<UserUtil.SetAccountIdByAdmin key="address" accountId={null} />, ["new@example.com", "other@example.com"]],
      [<UserUtil.SetPhoneByAdmin key="number" phone={null} />, ["010-1234-5678", "010-8765-4321"]],
    ] as const) {
      states.length = 0;
      const screen = screenOf(node);
      expect(screen.box()).toBeUndefined();
      screen.press(icons.edit);
      screen.tick(true);
      expect(screen.box()?.checked).toBe(true);
      screen.press(icons.cancel);
      screen.press(icons.edit);
      expect(screen.box()?.checked).toBe(false);
      screen.type(typed);
      await screen.press(icons.save);
      expect(moved).toHaveBeenLastCalledWith("u1", typed, false);
      screen.press(icons.edit);
      screen.type(other);
      screen.tick(true);
      await screen.press(icons.save);
      expect(moved).toHaveBeenLastCalledWith("u1", other, true);
    }
  });

  test("asks nothing of the kind for a new password", () => {
    const screen = screenOf(<UserUtil.SetPasswordByAdmin />);
    screen.press(icons.edit);
    expect(screen.box()).toBeUndefined();
  });

  test("says nothing of passkeys a member does not have", async () => {
    expect((await openEditor(<UserUtil.SetAccountIdByAdmin accountId={null} />, 0)).says(note)).toBe(false);
  });
});
