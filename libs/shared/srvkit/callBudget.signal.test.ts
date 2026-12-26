import { beforeAll, describe, expect, it } from "bun:test";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { configureSignalTest, getOrSetupSignalTestFetch } from "akanjs/test";
import type { ModulesOptions } from "../lib/option";
import type { fetch as sharedFetch } from "../lib/useServer";
import { inOneMoment } from "./oneMoment.spec";

configureSignalTest({
  env: {
    mailer: { address: "smtp.invalid", auth: { user: "sender@smtp.invalid", pass: "" } },
  } satisfies ModulesOptions,
});

const callsUntilRefused = async (call: () => Promise<unknown>, most: number) => {
  for (let callNum = 0; callNum < most; callNum++) {
    const refusal = await call().then(
      () => null,
      (error: unknown) => String(error),
    );
    if (refusal) return { callNum, refusal };
  }
  return { callNum: most, refusal: null };
};

describe("What one caller may ask in a while", () => {
  let fetch: typeof sharedFetch;

  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
  });

  it("lets one account have five codes in an hour, whatever the addresses", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    await inOneMoment(async () => {
      const send = async () => await agent.fetch.requestEmailCodeInActiveUser(userSpec.testEmail());
      const { callNum, refusal } = await callsUntilRefused(send, 6);
      expect([callNum, refusal]).toEqual([5, expect.stringContaining("base.error.tooManyRequests")]);
    });
  });

  it("lets one draft ask only so often whether an address has an account", async () => {
    const guesser = fetch.clone() as typeof sharedFetch;
    const { userId, signupToken } = await guesser.generatePrepareUser(null);
    await inOneMoment(async () => {
      const guess = async () => await guesser.setAccountIdInPrepareUser(userId, userSpec.testEmail(), signupToken);
      expect((await callsUntilRefused(guess, 61)).refusal).toContain("base.error.tooManyRequests");
    });
  });
});
