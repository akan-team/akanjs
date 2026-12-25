import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";

let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;

configureTestEnv();

beforeAll(async () => {
  ({ st } = await import("../st"));
  ({ fetch } = await import("../useClient"));
});

afterEach(() => st.set({ phoneCode: "", phoneCodeAt: null, messages: [] }));

const phone = "010-1234-5678";
const senders = [
  { action: "requestPhoneCodeForSetPassword", send: () => st.do.requestPhoneCodeForSetPassword() },
  { action: "setPhoneInPrepareUser", send: () => st.do.setPhoneInPrepareUser("u1", phone) },
  { action: "requestPhoneCodeForSignin", send: () => st.do.requestPhoneCodeForSignin(phone) },
  { action: "startPhoneSign", send: () => st.do.startPhoneSign({ signinHref: "/signin", signupHref: "/signup" }) },
] as const;

const answerWith = (action: string, answer: () => Promise<unknown>) => {
  const asked = mock(answer);
  Object.assign(fetch, { [action]: asked });
  return asked;
};
const refuse = async () => {
  throw new Err("user.error.tooManyPhoneCodes");
};

for (const { action, send } of senders)
  describe(`UserStore.${action}`, () => {
    test("a code that was refused holds back no second try", async () => {
      st.set({ phone });
      const asked = answerWith(action, refuse);
      await expect(send()).rejects.toThrow();
      expect(st.get().phoneCodeAt).toBeNull();
      await expect(send()).rejects.toThrow();
      expect(asked).toHaveBeenCalledTimes(2);
    });

    test("a refused resend keeps the time of the code that was sent", async () => {
      const sentAt = dayjs().subtract(1, "minute");
      st.set({ phone, phoneCodeAt: sentAt });
      answerWith(action, refuse);
      await expect(send()).rejects.toThrow();
      expect(st.get().phoneCodeAt?.valueOf()).toBe(sentAt.valueOf());
    });

    test("a second press while the first waits sends one code", async () => {
      st.set({ phone });
      let answer: (error: Error) => void = () => undefined;
      const asked = answerWith(action, () => new Promise((_, reject) => (answer = reject)));
      const first = send();
      expect(st.get().phoneCodeAt).not.toBeNull();
      await send();
      expect(asked).toHaveBeenCalledTimes(1);
      answer(new Err("user.error.tooManyPhoneCodes"));
      await expect(first).rejects.toThrow();
    });
  });
