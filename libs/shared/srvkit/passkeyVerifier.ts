import { passkeyPromptMinutes } from "@libs/shared/common";
import type { PasskeyOptions } from "@libs/util/lib/option";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { getEnv } from "akanjs/base";
import { AppHosts, Logger } from "akanjs/common";

import { Err } from "../lib/dict";

type PasskeyLibrary = typeof import("@simplewebauthn/server");

export interface PasskeyCredential {
  credentialId: string;
  transports: string[];
}

export interface StoredPasskey extends PasskeyCredential {
  publicKey: string;
  user: string;
}

export interface NewPasskey extends PasskeyCredential {
  publicKey: string;
  counter: number;
  backedUp: boolean;
}

export interface PasskeyUse {
  counter: number;
  backedUp: boolean;
}

export interface PasskeyHolder {
  userId: string;
  userName: string;
  displayName: string;
  passkeys: PasskeyCredential[];
}

export interface PasskeyExpectation {
  challenge: string;
  hosts: readonly string[];
}

export class PasskeyVerifier {
  static readonly attemptMinutes = 2 * passkeyPromptMinutes;
  static readonly #timeout = passkeyPromptMinutes * 60_000;
  //? A browser refuses an address, a port, an IP or a pattern here, and only once somebody presses the button.
  static readonly #domain = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)*[a-z](?:[a-z\d-]*[a-z\d])?$/;
  //? ES256, EdDSA, RS256: named here, since the library's own list follows the runtime and a replica may run another one.
  static readonly #algorithms = [-7, -8, -257];
  static readonly #logger = new Logger("Passkey");
  static #options: PasskeyOptions | null = null;
  static #library: Promise<PasskeyLibrary> | null = null;

  static configure(options?: PasskeyOptions | null) {
    const rpId = options?.rpId;
    if (rpId && !PasskeyVerifier.#domain.test(rpId)) throw new Err("passkey.error.rpIdNotDomain", { rpId });
    PasskeyVerifier.#options = rpId ? options : null;
  }

  static get isOn() {
    return !!PasskeyVerifier.#options;
  }

  //? An app without passkeys must not pay for it: the library takes some 15 MB and patches the global `Reflect`.
  static async #load() {
    PasskeyVerifier.#library ??= import("@simplewebauthn/server");
    return await PasskeyVerifier.#library;
  }

  static get #relyingParty() {
    const { rpId = "", name } = PasskeyVerifier.#options ?? {};
    return { rpID: rpId, rpName: name ?? getEnv().appName };
  }

  static async creationOptions({ userId, userName, displayName, passkeys }: PasskeyHolder) {
    const { generateRegistrationOptions } = await PasskeyVerifier.#load();
    return await generateRegistrationOptions({
      ...PasskeyVerifier.#relyingParty,
      userID: new TextEncoder().encode(userId),
      userName,
      userDisplayName: displayName,
      timeout: PasskeyVerifier.#timeout,
      attestationType: "none",
      excludeCredentials: passkeys.map(({ credentialId, transports }) => ({ id: credentialId, transports })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      supportedAlgorithmIDs: PasskeyVerifier.#algorithms,
    });
  }

  static async signinOptions() {
    const { generateAuthenticationOptions } = await PasskeyVerifier.#load();
    const { rpID } = PasskeyVerifier.#relyingParty;
    return await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      timeout: PasskeyVerifier.#timeout,
    });
  }

  static credentialIdOf(answer: unknown) {
    const id = (answer as { id?: unknown } | null | undefined)?.id;
    return typeof id === "string" ? id : "";
  }

  static async verifyCreation(answer: unknown, { challenge, hosts }: PasskeyExpectation): Promise<NewPasskey | null> {
    return await PasskeyVerifier.#acceptedOrNull("new passkey", async () => {
      const { verifyRegistrationResponse } = await PasskeyVerifier.#load();
      const { registrationInfo } = await verifyRegistrationResponse({
        response: answer as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: PasskeyVerifier.#ownOriginOf(answer, hosts),
        expectedRPID: PasskeyVerifier.#relyingParty.rpID,
        requireUserVerification: true,
        supportedAlgorithmIDs: PasskeyVerifier.#algorithms,
      });
      if (!registrationInfo) return null;
      const { credential, credentialBackedUp } = registrationInfo;
      return {
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: (credential.transports ?? []).filter((transport) => typeof transport === "string").slice(0, 8),
        backedUp: credentialBackedUp,
      };
    });
  }

  static async verifySignin(
    answer: unknown,
    { credentialId, publicKey, user }: StoredPasskey,
    { challenge, hosts }: PasskeyExpectation,
  ): Promise<PasskeyUse | null> {
    return await PasskeyVerifier.#acceptedOrNull("sign-in", async () => {
      const { verifyAuthenticationResponse } = await PasskeyVerifier.#load();
      const response = answer as AuthenticationResponseJSON;
      const { verified, authenticationInfo } = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: PasskeyVerifier.#ownOriginOf(answer, hosts),
        expectedRPID: PasskeyVerifier.#relyingParty.rpID,
        requireUserVerification: true,
        //? The counter is compared by the write that stores it, so of two answers with one count a single one passes.
        credential: { id: credentialId, publicKey: new Uint8Array(Buffer.from(publicKey, "base64url")), counter: 0 },
      });
      if (!verified) return PasskeyVerifier.#refuse("sign-in", "the signature does not match the stored key");
      //? The library leaves the user handle to its caller.
      if (response.response.userHandle !== Buffer.from(user).toString("base64url"))
        return PasskeyVerifier.#refuse("sign-in", "the user handle names another account");
      return { counter: authenticationInfo.newCounter, backedUp: authenticationInfo.credentialBackedUp };
    });
  }

  static #ownOriginOf(answer: unknown, hosts: readonly string[]) {
    const { clientDataJSON = "" } = (answer as { response?: { clientDataJSON?: string } }).response ?? {};
    const { origin, crossOrigin } = JSON.parse(Buffer.from(clientDataJSON, "base64url").toString()) as {
      origin?: unknown;
      crossOrigin?: unknown;
    };
    //? The library passes an answer from inside another site's frame when the browser does not name that site.
    if (typeof origin !== "string" || crossOrigin === true) return [];
    return PasskeyVerifier.isOwnOrigin(origin, hosts) ? [origin] : [];
  }

  //? Security: a page on any subdomain may ask for the domain's passkeys, so one the app does not serve is refused here.
  static isOwnOrigin(origin: string, hosts: readonly string[]) {
    const url = URL.parse(origin);
    const { rpID } = PasskeyVerifier.#relyingParty;
    if (!rpID || url?.origin !== origin) return false;
    if (url.hostname !== rpID && !url.hostname.endsWith(`.${rpID}`)) return false;
    if (getEnv().operationMode === "local") return true;
    return url.protocol === "https:" && AppHosts.allows(url.host, hosts);
  }

  static async #acceptedOrNull<Accepted>(act: string, verify: () => Promise<Accepted | null>) {
    try {
      return await verify();
    } catch (error) {
      return PasskeyVerifier.#refuse(act, error instanceof Error ? error.message : String(error));
    }
  }

  //? The reason holds what the browser sent, so it is written as one quoted line and never told to the caller.
  static #refuse(act: string, reason: string) {
    PasskeyVerifier.#logger.warn(`${act} refused: ${JSON.stringify(reason.slice(0, 300))}`);
    return null;
  }
}
