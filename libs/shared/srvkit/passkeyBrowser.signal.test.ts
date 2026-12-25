import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as passkeySpec from "@libs/shared/lib/passkey/passkey.signal.spec";
import { configureSignalTest, getOrSetupSignalTestFetch, until } from "akanjs/test";

import type * as option from "../lib/option";
import type { fetch as sharedFetch } from "../lib/useServer";
import { PasskeyBrowser } from "./passkeyBrowser.spec";
import { type SecuritySignal, setSecuritySignalHook } from "./securitySignalHook";

configureSignalTest({
  holdJobs: true,
  env: {
    mailer: { address: "smtp.invalid", auth: { user: "sender@smtp.invalid", pass: "" } },
    security: { verifies: [], sso: {}, passkey: { rpId: "localhost" } },
  } satisfies option.ModulesOptions,
});

//? Drives headless Chrome and its virtual authenticator through Bun.WebView: AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("passkeys in a browser", () => {
  let fetch: typeof sharedFetch;
  let browser: PasskeyBrowser;
  let member: passkeySpec.Member;
  const signals: SecuritySignal[] = [];
  const add = async () => {
    const { ticket, options } = await member.fetch.startPasskey(null);
    const { value, code } = await browser.create(options);
    if (!value) throw new Error(`the browser made no passkey: ${code ?? "closed"}`);
    return await member.fetch.addPasskey(ticket ?? "", value);
  };
  const signin = async (option?: { autofill: boolean }) => {
    const prompt = await fetch.startPasskeySignin();
    const { value } = await browser.get(prompt?.options, option);
    const { jwt } = await fetch.signinWithPasskey(prompt?.ticket ?? "", value ?? {});
    return (await (fetch.clone({ jwt }) as typeof sharedFetch).getSelf())?.id;
  };

  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    member = await passkeySpec.getMember();
    browser = await PasskeyBrowser.open();
    setSecuritySignalHook({ onSignal: (signal) => void signals.push(signal) });
  }, 30_000);
  afterAll(() => browser.close());

  it("follows a member from the first passkey to a second device, a lost one and a removed key", async () => {
    const phone = await browser.addDevice();
    const onPhone = await add();
    expect([await signin(), await signin(), await signin({ autofill: true })]).toEqual(Array(3).fill(member.id));

    const again = await member.fetch.startPasskey(null);
    expect(await browser.create(again.options)).toEqual({ code: "passkeyHeldHere" });
    const lost = (await browser.takeAway(phone)).at(0);
    if (!lost) throw new Error("the phone kept no passkey");

    const laptop = await browser.addDevice();
    await add();
    expect(await signin()).toBe(member.id);
    await member.fetch.removePasskeyOfSelf(onPhone.id, null);
    await browser.takeAway(laptop);

    const found = await browser.addDevice();
    await browser.give(found, lost);
    await expect(signin()).rejects.toThrow("passkey.error.notAccepted");
    await browser.takeAway(found);
  }, 60_000);

  it("refuses a copy of the key that is behind the device it was taken from", async () => {
    const device = await browser.addDevice();
    const { id } = await add();
    const [, ...ids] = [await signin(), await signin()];
    expect(ids).toEqual([member.id]);
    const copied = (await browser.takeAway(device)).at(0);
    if (!copied) throw new Error("the device kept no passkey");
    const copy = await browser.addDevice();
    await browser.give(copy, { ...copied, signCount: 0 });
    await expect(signin()).rejects.toThrow("passkey.error.notAccepted");
    await until(() => signals.find((signal) => signal.kind === "passkeyCounter" && signal.passkeyId === id));
    await browser.takeAway(copy);
  }, 60_000);

  it("answers nothing for a device that does not know who holds it", async () => {
    const device = await browser.addDevice({ isVerified: false });
    const { options } = await member.fetch.startPasskey(null);
    expect(await browser.create(options)).toEqual({ value: null });
    await browser.takeAway(device);
  }, 60_000);
});
