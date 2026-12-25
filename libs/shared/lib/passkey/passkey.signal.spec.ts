import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { getOrSetupSignalTestFetch } from "akanjs/test";

import type * as cnst from "../cnst";
import type { fetch as sharedFetch } from "../useServer";

type SharedFetch = typeof sharedFetch;

export const passkeyOrigin = "http://localhost:3000";
export const memberPassword = "correct horse battery";

export interface Member {
  id: string;
  accountId: string;
  fetch: SharedFetch;
  accessToken: cnst.util.AccessToken;
}

export const signinMember = async (accountId: string) => {
  const fetch = (await getOrSetupSignalTestFetch<SharedFetch>()).clone() as SharedFetch;
  const accessToken = await fetch.signinWithPassword(accountId, memberPassword);
  return { accessToken, fetch: fetch.clone({ jwt: accessToken.jwt }) as SharedFetch };
};

export const getMember = async (): Promise<Member> => {
  const fetch = (await getOrSetupSignalTestFetch<SharedFetch>()).clone() as SharedFetch;
  const accountId = userSpec.testEmail();
  const { userId, signupToken } = await fetch.generatePrepareUserWithAccountId(accountId, true);
  await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
  await fetch.setPasswordInPrepareUser(userId, accountId, memberPassword, signupToken);
  const accessToken = await fetch.activateUser(userId, signupToken);
  return { id: userId, accountId, accessToken, fetch: fetch.clone({ jwt: accessToken.jwt }) as SharedFetch };
};

type Prompt = Pick<cnst.PasskeyPrompt, "options">;

interface AnswerOption {
  origin?: string;
  rpId?: string;
  challenge?: string;
  type?: string;
  userId?: string | null;
  isVerified?: boolean;
  crossOrigin?: boolean;
}

/** A passkey made of the bytes the WebAuthn standard asks for, so a test can answer wrongly in one place at a time. */
export class SoftPasskey {
  readonly credentialId: string;
  counter = 0;
  #keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  #userId = "";
  constructor(credentialId = randomBytes(32).toString("base64url")) {
    this.credentialId = credentialId;
  }
  create(prompt: Prompt, option: AnswerOption = {}) {
    const { challenge, rp, user } = prompt.options as { challenge: string; rp: { id: string }; user: { id: string } };
    this.#userId = Buffer.from(user.id, "base64url").toString();
    const id = Buffer.from(this.credentialId, "base64url");
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(id.length);
    const attested = Buffer.concat([Buffer.alloc(16), idLength, id, this.#coseKey()]);
    const authData = Buffer.concat([this.#authData({ rpId: rp.id, ...option }, 0x40), attested]);
    const authDataHead = Buffer.from([0x59, authData.length >> 8, authData.length & 0xff]);
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3]),
      SoftPasskey.#cborText("fmt"),
      SoftPasskey.#cborText("none"),
      SoftPasskey.#cborText("attStmt"),
      Buffer.from([0xa0]),
      SoftPasskey.#cborText("authData"),
      authDataHead,
      authData,
    ]);
    return this.#answerOf({
      clientDataJSON: SoftPasskey.#clientData({ challenge, type: "webauthn.create", ...option }).toString("base64url"),
      attestationObject: attestationObject.toString("base64url"),
      transports: ["internal"],
    });
  }
  get(prompt: Prompt, option: AnswerOption = {}) {
    const { challenge, rpId } = prompt.options as { challenge: string; rpId: string };
    const authData = this.#authData({ rpId, ...option });
    const clientData = SoftPasskey.#clientData({ challenge, type: "webauthn.get", ...option });
    const signed = Buffer.concat([authData, createHash("sha256").update(clientData).digest()]);
    const { userId = this.#userId } = option;
    return this.#answerOf({
      clientDataJSON: clientData.toString("base64url"),
      authenticatorData: authData.toString("base64url"),
      signature: sign("sha256", signed, this.#keys.privateKey).toString("base64url"),
      userHandle: userId === null ? null : Buffer.from(userId).toString("base64url"),
    });
  }
  changeKey() {
    this.#keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  }
  #answerOf(response: Record<string, unknown>) {
    const { credentialId: id } = this;
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response };
  }
  #authData({ rpId = "", isVerified = true }: AnswerOption, extraFlags = 0) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const flags = 0x01 | (isVerified ? 0x04 : 0) | extraFlags;
    return Buffer.concat([createHash("sha256").update(rpId).digest(), Buffer.from([flags]), counter]);
  }
  #coseKey() {
    const { x = "", y = "" } = this.#keys.publicKey.export({ format: "jwk" });
    return Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      Buffer.from(x, "base64url"),
      Buffer.from([0x22, 0x58, 0x20]),
      Buffer.from(y, "base64url"),
    ]);
  }
  static #clientData({ origin = passkeyOrigin, challenge, type, crossOrigin = false }: AnswerOption) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin }));
  }
  static #cborText(text: string) {
    return Buffer.concat([Buffer.from([0x60 + text.length]), Buffer.from(text)]);
  }
}

export const addPasskey = async ({ fetch }: Pick<Member, "fetch">, soft = new SoftPasskey(), option?: AnswerOption) => {
  const prompt = await fetch.startPasskey(null);
  const passkey = await fetch.addPasskey(prompt.ticket ?? "", soft.create(prompt, option));
  return { soft, passkey };
};

export const signinWith = async (soft: SoftPasskey, option?: AnswerOption) => {
  const fetch = (await getOrSetupSignalTestFetch<SharedFetch>()).clone() as SharedFetch;
  const prompt = await fetch.startPasskeySignin();
  if (!prompt) throw new Error("passkeys are off");
  const accessToken = await fetch.signinWithPasskey(prompt.ticket ?? "", soft.get(prompt, option));
  return { accessToken, fetch: fetch.clone({ jwt: accessToken.jwt }) as SharedFetch };
};
