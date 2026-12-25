import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { SignStep } from "@libs/shared/common";
import { dayjs } from "akanjs/base";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";

let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;
const push = mock((_href: string) => undefined);

configureTestEnv();

beforeAll(async () => {
  const client = await import("akanjs/client");
  mock.module("akanjs/client", () => ({ ...client, router: { push } }));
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

const failures = {
  serverFailed: () => new Err("internalError", undefined, { statusCode: 500 }),
  textUnanswered: () => new Err("util.error.textUnanswered", undefined, { statusCode: 500 }),
  textNotSent: () => new Err("util.error.textNotSent", undefined, { statusCode: 500 }),
  answerLost: () => new Err("base.error.serverUnreachable", undefined, { statusCode: 503 }),
  tooSlow: () => new Err("base.error.gatewayTimeout", undefined, { statusCode: 408 }),
  tooManyRequests: () => new Err("base.error.tooManyRequests", { seconds: 9 }, { statusCode: 429 }),
};
const failing = (action: string, failure: keyof typeof failures) =>
  answerWith(action, async () => {
    throw failures[failure]();
  });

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

for (const { action, send } of senders.slice(0, 3))
  describe(`UserStore.${action} beside its code field`, () => {
    test("a text that may still come leaves its code to be entered, and the next one to wait", async () => {
      for (const failure of ["serverFailed", "textUnanswered"] as const) {
        st.set({ phone, phoneCodeAt: null });
        const asked = failing(action, failure);
        await expect(send()).rejects.toThrow();
        expect(st.get().phoneCodeAt).not.toBeNull();
        await send();
        expect(asked).toHaveBeenCalledTimes(1);
      }
    });

    test("an answer lost on the way leaves the code to be entered, and the next press goes out", async () => {
      for (const failure of ["answerLost", "tooSlow"] as const) {
        st.set({ phone, phoneCodeAt: null });
        const asked = failing(action, failure);
        await expect(send()).rejects.toThrow();
        expect(st.get().phoneCodeAt).not.toBeNull();
        await expect(send()).rejects.toThrow();
        expect(asked).toHaveBeenCalledTimes(2);
      }
    });

    test("a text that surely did not go opens no code field", async () => {
      for (const failure of ["textNotSent", "tooManyRequests"] as const) {
        st.set({ phone, phoneCodeAt: null });
        failing(action, failure);
        await expect(send()).rejects.toThrow();
        expect(st.get().phoneCodeAt).toBeNull();
      }
    });
  });

describe("a page that asks for the number and leaves the code to the next one", () => {
  const redirect = "/signup/phoneCode";

  test("goes on with a sign-up whose text may still come, and stays when none went or the answer was lost", async () => {
    const wentOn: string[] = [];
    for (const failure of Object.keys(failures) as (keyof typeof failures)[]) {
      st.set({ phone, phoneCodeAt: null });
      push.mockClear();
      failing("setPhoneInPrepareUser", failure);
      await expect(st.do.setPhoneInPrepareUser("u1", phone, { redirect })).rejects.toThrow();
      if (push.mock.calls.length) wentOn.push(failure);
    }
    expect(wentOn).toEqual(["serverFailed", "textUnanswered"]);
  });

  test("lets a number be sent again at once, since it has no field to wait beside", async () => {
    for (const failure of Object.keys(failures) as (keyof typeof failures)[]) {
      st.set({ phone, phoneCodeAt: null });
      const asked = failing("startPhoneSign", failure);
      for (let time = 0; time < 2; time++)
        await expect(st.do.startPhoneSign({ signinHref: "/signin", signupHref: "/signup" })).rejects.toThrow();
      expect(asked).toHaveBeenCalledTimes(2);
    }
  });
});

describe("UserStore.requestEmailCodeInPrepareUser", () => {
  test("empties the box of the old code, and keeps the new one typed before the answer came", async () => {
    st.set({ emailCode: "111111" });
    answerWith("requestEmailCodeInPrepareUser", async () => true);
    await st.do.requestEmailCodeInPrepareUser("u1");
    expect(st.get().emailCode).toBe("");

    st.set({ emailCode: "11" });
    const answer = Promise.withResolvers<boolean>();
    answerWith("requestEmailCodeInPrepareUser", () => answer.promise);
    const slow = st.do.requestEmailCodeInPrepareUser("u1");
    st.set({ emailCode: "222222" });
    answer.resolve(true);
    await slow;
    expect(st.get().emailCode).toBe("222222");
  });
});

describe("a sign-in step that failed", () => {
  const steps = {
    signinWithPassword: { step: "signin", run: () => st.do.signinWithPassword({ redirect: "/" }) },
    userExistsHasAccountId: {
      step: "accountId",
      run: () => st.do.generatePrepareUserWithAccountId({ redirect: "/signup/code" }),
    },
    requestEmailCodeInPrepareUser: { step: "resendCode", run: () => st.do.requestEmailCodeInPrepareUser("u1") },
    verifyEmailInPrepareUser: { step: "emailCode", run: () => st.do.verifyEmailInPrepareUser("u1") },
    setPasswordInPrepareUser: {
      step: "password",
      run: () => st.do.setPasswordInPrepareUser("u1", { redirect: "/signup/name" }),
    },
  } satisfies { [endpoint: string]: { step: SignStep; run: () => Promise<void> } };
  const fill = () =>
    st.set({ accountId: "a@akanjs.com", emailCode: "123456", password: "password1", passwordConfirm: "password1" });

  test("is told in a toast on a screen without a note for it, and in the note alone where one stands", async () => {
    const { msg } = await import("@libs/shared/client");
    const { SignProblemNotes } = await import("@libs/shared/webkit");
    const toast = spyOn(msg, "error").mockImplementation(() => undefined);
    for (const [endpoint, { step, run }] of Object.entries(steps)) {
      fill();
      toast.mockClear();
      answerWith(endpoint, async () => {
        throw new Err("base.error.tooManyRequests", { seconds: 9 }, { statusCode: 429 });
      });
      await expect(run()).rejects.toThrow();
      expect(toast.mock.calls).toEqual([["base.error.tooManyRequests", { key: step, data: { seconds: 9 } }]]);

      const leave = SignProblemNotes.show([step]);
      await expect(run()).rejects.toThrow();
      expect(toast).toHaveBeenCalledTimes(1);
      expect(st.get().signProblem).toMatchObject({ step, key: "base.error.tooManyRequests" });
      leave();
    }
    toast.mockRestore();
  });

  test("says that it did not work where the failure names no text", async () => {
    const { msg } = await import("@libs/shared/client");
    const toast = spyOn(msg, "error").mockImplementation(() => undefined);
    fill();
    answerWith("signinWithPassword", async () => {
      throw new Err("internalError", undefined, { statusCode: 500 });
    });
    await expect(steps.signinWithPassword.run()).rejects.toThrow();
    expect(toast.mock.calls).toEqual([["user.signFailed", { key: "signin" }]]);
    toast.mockRestore();
  });
});
