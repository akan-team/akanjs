import { describe, expect, test } from "bun:test";
import { mount } from "akanjs/test/ui";
import { Err } from "../dict";
import * as User from "./User.Util";

const refuse = () => {
  throw new Err("user.error.accountIdAlreadyExists");
};
const refused = "AccountId already exists";

const userId = "0123456789abcdef01234567";

const editors = [
  {
    name: "SetAccountIdByAdmin",
    action: "setAccountIdByAdmin",
    typed: "new@example.com",
    show: <User.SetAccountIdByAdmin accountId="old@example.com" />,
    before: "old@example.com",
    after: "new@example.com",
    done: "Account ID changed successfully.",
    sent: [userId, "new@example.com", false],
  },
  {
    name: "SetPasswordByAdmin",
    action: "setPasswordByAdmin",
    typed: "long-enough",
    show: <User.SetPasswordByAdmin />,
    before: "",
    after: "",
    done: "Password changed successfully.",
    sent: [userId, "long-enough"],
  },
  {
    name: "SetPhoneByAdmin",
    action: "setPhoneByAdmin",
    typed: "010-1234-5678",
    show: <User.SetPhoneByAdmin phone="010-0000-0000" />,
    before: "010-0000-0000",
    after: "010-1234-5678",
    done: "Phone Number changed successfully.",
    sent: [userId, "010-1234-5678", false],
  },
] as const;

const open = async (node: (typeof editors)[number]["show"], action = "", answer: unknown = true, passkeyNum = 0) => {
  const screen = await mount(node, {
    state: { user: { id: userId } },
    answers: { passkeyInsightInUser: { count: passkeyNum }, [action]: answer },
  });
  const field = () => screen.byRole("textbox");
  //? The three buttons are icons with no name: edit alone, then save beside cancel.
  const buttons = () => screen.allByRole("button", "");
  return {
    screen,
    field,
    buttons,
    edit: async () => await screen.press(buttons()[0]),
    save: async () => await screen.press(buttons()[0]),
    cancel: async () => await screen.press(buttons()[1]),
    type: async (text: string) => await screen.type(field(), text),
  };
};

for (const { name, action, typed, show, before, after, done, sent } of editors)
  describe(`User.Util.${name}`, () => {
    test("a refused save leaves the field open with what was typed, says why, and can be tried again", async () => {
      let answer: () => unknown = refuse;
      const { screen, field, buttons, edit, save, type } = await open(show, action, () => answer());
      await edit();
      await type(typed);
      await save();

      expect(field()).toMatchObject({ value: typed, disabled: false });
      expect(buttons()[1]).toHaveProperty("disabled", false);
      expect(screen.messages()).toEqual([refused]);

      answer = () => true;
      await save();
      expect(screen.calls(action)).toEqual([[...sent], [...sent]]);
      expect(field()).toMatchObject({ value: after, disabled: true });
      expect(screen.messages()).toEqual([done]);
    });

    test("Enter saves as the button does, and waits for the answer", async () => {
      const held = Promise.withResolvers<boolean>();
      const { screen, field, buttons, edit, type } = await open(show, action, () => held.promise);
      await edit();
      await type(typed);
      await screen.key(field(), "Enter");
      expect(field()).toMatchObject({ value: typed, disabled: true });
      expect(buttons().map((button) => button.matches(":disabled"))).toEqual([true, true]);

      held.reject(new Err("user.error.accountIdAlreadyExists"));
      await screen.settle();
      expect(screen.calls(action)).toHaveLength(1);
      expect(field()).toMatchObject({ value: typed, disabled: false });
    });

    test("a cancelled edit goes back to what is saved", async () => {
      const { field, edit, save, cancel, type } = await open(show, action);
      await edit();
      await type(typed);
      await cancel();
      expect(field()).toMatchObject({ value: before, disabled: true });

      await edit();
      await type(typed);
      await save();
      await edit();
      await cancel();
      expect(field()).toHaveProperty("value", after);
    });
  });

test("an account with no phone number yet opens an empty field, which cannot be saved", async () => {
  const { field, buttons, edit } = await open(<User.SetPhoneByAdmin phone={null} />);
  await edit();
  expect(field()).toHaveProperty("value", "");
  expect(buttons()[0]).toHaveProperty("disabled", true);
});

describe("the console before it moves an account", () => {
  const note = /replacing it removes this member's passkeys \(\d+\)/;
  //? Both fields are secret, so a console is never given what the account has and shows neither.
  const consoles = {
    address: <User.SetAccountIdByAdmin accountId={null} />,
    number: <User.SetPhoneByAdmin phone={null} />,
  };

  for (const [moved, show] of Object.entries(consoles))
    test(`says that the member's passkeys go with another ${moved}, once it is edited`, async () => {
      const { screen, edit, cancel } = await open(show, "", true, 2);
      expect(() => screen.byText(note)).toThrow("No element");
      await edit();
      expect(screen.byText(note).textContent).toContain("(2)");
      expect(screen.calls("passkeyInsightInUser")[0]).toContain(userId);
      await cancel();
      expect(() => screen.byText(note)).toThrow("No element");
    });

  for (const [moved, action, show, first, second] of [
    ["address", "setAccountIdByAdmin", consoles.address, "new@example.com", "other@example.com"],
    ["number", "setPhoneByAdmin", consoles.number, "010-1234-5678", "010-8765-4321"],
  ] as const)
    test(`asks afresh at each edit of the ${moved} whether the account goes to another person, and says so`, async () => {
      const { screen, edit, save, cancel, type } = await open(show, action);
      const box = () => screen.byRole("checkbox", /This account goes to another person/);
      expect(() => box()).toThrow("No checkbox");
      await edit();
      await screen.press(box());
      expect(box()).toHaveProperty("checked", true);
      await cancel();
      await edit();
      expect(box()).toHaveProperty("checked", false);
      await type(first);
      await save();
      await edit();
      await type(second);
      await screen.press(box());
      await save();
      expect(screen.calls(action)).toEqual([
        [userId, first, false],
        [userId, second, true],
      ]);
    });

  test("asks nothing of the kind for a new password", async () => {
    const { screen, edit } = await open(<User.SetPasswordByAdmin />);
    await edit();
    expect(() => screen.byRole("checkbox")).toThrow("No checkbox");
  });

  test("says nothing of passkeys a member does not have", async () => {
    const { screen, edit } = await open(consoles.address);
    await edit();
    expect(screen.calls("passkeyInsightInUser")).toHaveLength(1);
    expect(() => screen.byText(note)).toThrow("No element");
  });
});
