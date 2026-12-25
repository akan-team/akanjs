import { afterEach, beforeAll, expect, mock, test } from "bun:test";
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

afterEach(() => {
  push.mockClear();
  st.set({ phoneCode: "", phoneCodeAt: null, messages: [] });
});

const phone = "010-1234-5678";
const failWith = (key: string) =>
  Object.assign(fetch, {
    setPhoneInPrepareUser: async () => {
      throw new Err(key, undefined, { statusCode: 500 });
    },
  });

test("a sign-up whose text nobody confirmed goes on to the page that takes the code, and says so", async () => {
  failWith("util.error.textUnanswered");
  await expect(st.do.setPhoneInPrepareUser("u1", phone, { redirect: "/signup/phoneCode" })).rejects.toThrow(
    "util.error.textUnanswered",
  );
  expect(push.mock.calls.map(([href]) => href.split("&")[0])).toEqual(["/signup/phoneCode?userId=u1"]);
});

test("a sign-up whose text was refused stays where the number is typed", async () => {
  failWith("util.error.textNotSent");
  await expect(st.do.setPhoneInPrepareUser("u1", phone, { redirect: "/signup/phoneCode" })).rejects.toThrow();
  expect(push).not.toHaveBeenCalled();
});
