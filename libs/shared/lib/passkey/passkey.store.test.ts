import { afterEach, beforeAll, describe, expect, mock, setSystemTime, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { Err } from "akanjs/common";
import { configureTestEnv, until } from "akanjs/test";

let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;
let cnst: typeof import("../cnst");
const success = mock((_key: string) => undefined);
const failure = mock((_key: string) => undefined);

configureTestEnv();

beforeAll(async () => {
  await mock.module("@libs/shared/client", () => ({ msg: { success, error: failure } }));
  ({ st } = await import("../st"));
  ({ fetch } = await import("../useClient"));
  cnst = await import("../cnst");
  Object.assign(fetch, { passkeyListInSelf: async () => [], passkeyInsightInSelf: async () => ({ count: 0 }) });
});

afterEach(() => {
  setSystemTime();
  success.mockClear();
  failure.mockClear();
  st.set({ passkeyAdding: false, passkeyPrompt: null, passkeyRemoving: null, passkeyRemovalAsks: null, messages: [] });
});

const answerWith = (action: string, answer: () => Promise<unknown>) => {
  const asked = mock(answer);
  Object.assign(fetch, { [action]: asked });
  return asked;
};
const promptOf = (prompt: Partial<import("../cnst").PasskeyPrompt>) => new cnst.PasskeyPrompt().set(prompt);

describe("PasskeyStore, adding", () => {
  const made = { id: "made" } as never;
  const openWith = (ticket: string) =>
    st.set({ passkeyAdding: true, passkeyPrompt: promptOf({ ticket, options: { ticket } }), passkeyPromptAt: dayjs() });

  test("a prompt left open past five minutes is asked for anew as the button is pressed, a younger one is kept", async () => {
    const added = answerWith("addPasskey", async () => undefined);
    const asked = answerWith("getPasskeyPrompt", async () =>
      promptOf({ ticket: "second", options: { ticket: "second" } }),
    );
    const create = mock(async (_options: unknown) => made);
    openWith("first");
    setSystemTime(dayjs().add(4, "minute").toDate());
    await st.do.addPasskey(create);
    expect(asked).not.toHaveBeenCalled();
    expect(create).toHaveBeenLastCalledWith({ ticket: "first" });
    expect(added).toHaveBeenLastCalledWith("first", made);

    openWith("first");
    setSystemTime(dayjs().add(6, "minute").toDate());
    await st.do.addPasskey(create);
    expect(create).toHaveBeenLastCalledWith({ ticket: "second" });
    expect(added).toHaveBeenLastCalledWith("second", made);
  });

  test("makes nothing on the device when the new prompt asks for the password first", async () => {
    answerWith("getPasskeyPrompt", async () => promptOf({ asks: "password" }));
    const create = mock(async () => made);
    openWith("first");
    setSystemTime(dayjs().add(6, "minute").toDate());
    await st.do.addPasskey(create);
    expect(create).not.toHaveBeenCalled();
    expect(st.get()).toMatchObject({ passkeyAdding: true, passkeyPrompt: { asks: "password" } });
  });

  test("sends nothing when the device made none, says why, and keeps the prompt for another try", async () => {
    const added = answerWith("addPasskey", async () => undefined);
    openWith("first");
    for (const [code, said] of [
      ["passkeyHeldHere", "passkey.heldHere"],
      ["passkeyFailed", "passkey.failed"],
    ]) {
      await st.do.addPasskey(async () => {
        throw Object.assign(new Error("refused"), { code });
      });
      expect(failure).toHaveBeenLastCalledWith(said);
    }
    await st.do.addPasskey(async () => null);
    expect(failure).toHaveBeenCalledTimes(2);
    expect(added).not.toHaveBeenCalled();
    expect(st.get().passkeyPrompt?.ticket).toBe("first");
  });

  test("the prompt stays until the server has answered, so the open dialog asks for no other one", async () => {
    let answer: () => void = () => undefined;
    const added = answerWith("addPasskey", () => new Promise<void>((resolve) => (answer = resolve)));
    openWith("first");
    const adding = st.do.addPasskey(async () => made);
    await until(() => added.mock.calls.length === 1);
    expect(st.get().passkeyPrompt?.ticket).toBe("first");
    answer();
    await adding;
    expect(st.get()).toMatchObject({ passkeyAdding: false, passkeyPrompt: null });
  });

  test("a refused answer leaves the dialog open without the ticket it used up", async () => {
    answerWith("addPasskey", async () => {
      throw new Err("passkey.error.notAccepted");
    });
    openWith("first");
    await expect(st.do.addPasskey(async () => made)).rejects.toThrow();
    expect(st.get()).toMatchObject({ passkeyAdding: true, passkeyPrompt: null });
  });

  test("closes when no prompt can be had, and stays open at a wrong password", async () => {
    const refuse = async () => {
      throw new Err("user.error.wrongPassword");
    };
    answerWith("startPasskey", refuse);
    st.set({ passkeyAdding: true });
    await expect(st.do.startPasskey("wrong")).rejects.toThrow();
    expect(st.get().passkeyAdding).toBe(true);
    answerWith("getPasskeyPrompt", refuse);
    await expect(st.do.getPasskeyPrompt()).rejects.toThrow();
    expect(st.get().passkeyAdding).toBe(false);
  });
});

describe("PasskeyStore, removing", () => {
  test("shows what the server asks for first, and closes once the passkey is gone", async () => {
    st.set({ passkeyRemoving: "p1" });
    answerWith("removePasskeyOfSelf", async () => promptOf({ asks: "password" }));
    await st.do.removePasskeyOfSelf();
    expect(st.get()).toMatchObject({ passkeyRemoving: "p1", passkeyRemovalAsks: "password" });
    expect(success).not.toHaveBeenCalled();

    const asked = answerWith("removePasskeyOfSelf", async () => promptOf({}));
    await st.do.removePasskeyOfSelf("the password");
    expect(asked).toHaveBeenCalledWith("p1", "the password");
    expect(st.get().passkeyRemoving).toBeNull();
    expect(success).toHaveBeenCalledWith("passkey.removeSuccess");
  });
});
