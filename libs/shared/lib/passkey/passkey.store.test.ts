import { afterEach, beforeAll, describe, expect, mock, setSystemTime, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";

let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;
let cnst: typeof import("../cnst");
const success = mock((_key: string) => undefined);

configureTestEnv();

beforeAll(async () => {
  await mock.module("@libs/shared/client", () => ({ msg: { success } }));
  ({ st } = await import("../st"));
  ({ fetch } = await import("../useClient"));
  cnst = await import("../cnst");
  Object.assign(fetch, { passkeyListInSelf: async () => [], passkeyInsightInSelf: async () => ({ count: 0 }) });
});

afterEach(() => {
  setSystemTime();
  success.mockClear();
  st.set({ passkeyAdding: false, passkeyPrompt: null, passkeyRemoving: null, passkeyRemovalAsks: null, messages: [] });
});

const answerWith = (action: string, answer: () => Promise<unknown>) => {
  const asked = mock(answer);
  Object.assign(fetch, { [action]: asked });
  return asked;
};
const promptOf = (prompt: Partial<import("../cnst").PasskeyPrompt>) => new cnst.PasskeyPrompt().set(prompt);

describe("PasskeyStore, adding", () => {
  test("a prompt left open past five minutes is asked for anew as the button is pressed, a younger one is kept", async () => {
    const asked = answerWith("startPasskey", async () => promptOf({ ticket: "first" }));
    await st.do.startPasskey();
    setSystemTime(dayjs().add(4, "minute").toDate());
    await st.do.renewPasskeyPrompt();
    expect(asked).toHaveBeenCalledTimes(1);
    setSystemTime(dayjs().add(2, "minute").toDate());
    answerWith("startPasskey", async () => promptOf({ ticket: "second" }));
    await st.do.renewPasskeyPrompt();
    expect(st.get().passkeyPrompt?.ticket).toBe("second");
  });

  test("the prompt stays until the server has answered, so the open dialog asks for no other one", async () => {
    let answer: () => void = () => undefined;
    answerWith("addPasskey", () => new Promise<void>((resolve) => (answer = resolve)));
    st.set({ passkeyAdding: true, passkeyPrompt: promptOf({ ticket: "first" }) });
    const adding = st.do.addPasskey("first", {});
    expect(st.get().passkeyPrompt?.ticket).toBe("first");
    answer();
    await adding;
    expect(st.get()).toMatchObject({ passkeyAdding: false, passkeyPrompt: null });
  });

  test("a refused answer leaves the dialog open without the ticket it used up", async () => {
    answerWith("addPasskey", async () => {
      throw new Err("passkey.error.notAccepted");
    });
    st.set({ passkeyAdding: true, passkeyPrompt: promptOf({ ticket: "first" }) });
    await expect(st.do.addPasskey("first", {})).rejects.toThrow();
    expect(st.get()).toMatchObject({ passkeyAdding: true, passkeyPrompt: null });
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
