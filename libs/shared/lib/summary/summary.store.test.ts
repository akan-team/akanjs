import { beforeAll, expect, test } from "bun:test";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";

let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;

configureTestEnv();

beforeAll(async () => {
  ({ st } = await import("../st"));
  ({ fetch } = await import("../useClient"));
});

test("a recount that is refused leaves the summary shown, not loading", async () => {
  st.set({ summaryLoading: false });
  let refuse: (error: Error) => void = () => undefined;
  Object.assign(fetch, { recountSummary: () => new Promise((_, reject) => (refuse = reject)) });
  const recount = st.do.recountSummary();
  expect(st.get().summaryLoading).toBe(true);
  refuse(new Err("base.error.requestFailed"));
  await expect(recount).rejects.toThrow();
  expect(st.get().summaryLoading).toBe(false);
});
