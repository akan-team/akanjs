import { afterEach, beforeEach, expect, test } from "bun:test";

import { PasskeyCeremony } from "./PasskeyCeremony";

const bytes = (...values: number[]) => new Uint8Array(values).buffer;
const asked: { publicKey: Record<string, unknown>; signal: AbortSignal; mediation?: string }[] = [];
let answer: (signal: AbortSignal) => Promise<unknown>;
const credentials = {
  create: async (option: (typeof asked)[number]) => {
    asked.push(option);
    return await answer(option.signal);
  },
  get: async (option: (typeof asked)[number]) => {
    asked.push(option);
    return await answer(option.signal);
  },
};
const credential = (response: Record<string, unknown>) => ({
  id: "-_8",
  rawId: bytes(251, 255),
  type: "public-key",
  getClientExtensionResults: () => ({}),
  response,
});
const failWith = (name: string) => async () => {
  throw new DOMException("said by the browser", name);
};
const untilAborted = (signal: AbortSignal) =>
  new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
const signinOptions = { challenge: "-_8", rpId: "example.com" };
const creationOptions = {
  challenge: "-_8",
  rp: { id: "example.com", name: "Example" },
  user: { id: "YQ", name: "a@example.com", displayName: "A" },
  pubKeyCredParams: [],
  excludeCredentials: [{ id: "AQ", type: "public-key" as const, transports: ["internal"] }],
};

const globals = globalThis as Record<string, unknown>;
const kept = { navigator: globals.navigator, window: globals.window, PublicKeyCredential: globals.PublicKeyCredential };
let canAutofill = true;
beforeEach(() => {
  asked.length = 0;
  canAutofill = true;
  const PublicKeyCredential = Object.assign(() => undefined, {
    isConditionalMediationAvailable: async () => canAutofill,
  });
  Object.assign(globals, {
    navigator: { credentials },
    PublicKeyCredential,
    window: { isSecureContext: true, PublicKeyCredential },
  });
});
afterEach(() => void Object.assign(globals, kept));

test("turns the server's text into the bytes a browser takes, and the browser's bytes back into text", async () => {
  answer = async () =>
    credential({
      clientDataJSON: bytes(1),
      authenticatorData: bytes(251, 255),
      signature: bytes(2, 3),
      userHandle: bytes(97),
    });
  expect(await new PasskeyCeremony().get(signinOptions)).toEqual({
    id: "-_8",
    rawId: "-_8",
    type: "public-key",
    clientExtensionResults: {},
    response: { clientDataJSON: "AQ", authenticatorData: "-_8", signature: "AgM", userHandle: "YQ" },
  });
  expect(asked[0]?.publicKey).toMatchObject({ challenge: new Uint8Array([251, 255]), rpId: "example.com" });

  answer = async () =>
    credential({ clientDataJSON: bytes(1), attestationObject: bytes(2), getTransports: () => ["internal"] });
  expect((await new PasskeyCeremony().create(creationOptions))?.response).toEqual({
    clientDataJSON: "AQ",
    attestationObject: "Ag",
    transports: ["internal"],
  });
  expect(asked[1]?.publicKey).toMatchObject({
    user: { id: new Uint8Array([97]), name: "a@example.com" },
    excludeCredentials: [{ id: new Uint8Array([1]), type: "public-key", transports: ["internal"] }],
  });
});

test("answers null for a person who closed the sheet, and names a device that holds one already", async () => {
  answer = failWith("NotAllowedError");
  expect(await new PasskeyCeremony().get(signinOptions)).toBeNull();
  expect(await new PasskeyCeremony().create(creationOptions)).toBeNull();
  answer = failWith("InvalidStateError");
  await expect(new PasskeyCeremony().create(creationOptions)).rejects.toMatchObject({ code: "passkeyHeldHere" });
  answer = failWith("SecurityError");
  await expect(new PasskeyCeremony().get(signinOptions)).rejects.toMatchObject({ code: "passkeyFailed" });
});

test("ends a waiting autofill when the button asks, and only its own when it goes", async () => {
  answer = untilAborted;
  const [zone, other] = [new PasskeyCeremony(), new PasskeyCeremony()];
  const waiting = zone.get(signinOptions, { autofill: true });
  await Bun.sleep(0);
  expect(asked[0]?.mediation).toBe("conditional");
  const byButton = other.get(signinOptions);
  expect(await waiting).toBeNull();
  await Bun.sleep(0);
  expect(asked[1]?.mediation).toBeUndefined();
  zone.cancel();
  expect(asked[1]?.signal.aborted).toBe(false);
  other.cancel();
  expect(await byButton).toBeNull();
});

test("asks for no autofill where the browser has none, or once a button was faster", async () => {
  answer = untilAborted;
  canAutofill = false;
  expect(await new PasskeyCeremony().get(signinOptions, { autofill: true })).toBeNull();
  canAutofill = true;
  const [zone, other] = [new PasskeyCeremony(), new PasskeyCeremony()];
  const late = zone.get(signinOptions, { autofill: true });
  const byButton = other.get(signinOptions);
  expect(await late).toBeNull();
  expect(asked).toHaveLength(1);
  other.cancel();
  await byButton;
});

test("is supported on a secure page with the browser API, and not in a native app", () => {
  expect(PasskeyCeremony.isSupported()).toBe(true);
  Object.assign(globals.window as object, { isSecureContext: false });
  expect(PasskeyCeremony.isSupported()).toBe(false);
  Object.assign(globals.window as object, { isSecureContext: true, PublicKeyCredential: undefined });
  expect(PasskeyCeremony.isSupported()).toBe(false);
});
