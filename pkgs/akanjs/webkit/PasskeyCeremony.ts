import { isNativeShell } from "../client/nativeShell";
import { WebkitError } from "./webkitError";

export interface PasskeyAnswer<Response> {
  id: string;
  rawId: string;
  type: string;
  clientExtensionResults: AuthenticationExtensionsClientOutputs;
  response: Response;
}

export type PasskeyCreation = PasskeyAnswer<{
  clientDataJSON: string;
  attestationObject: string;
  transports: string[];
}>;

export type PasskeyAssertion = PasskeyAnswer<{
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  userHandle: string | null;
}>;

//? Written out rather than left to `parseCreationOptionsFromJSON` and `toJSON`, which Safari has only since 18.4.
export class PasskeyCeremony {
  //? A page asks for one passkey at a time: a waiting autofill makes the browser refuse the button's own request.
  static #pending: AbortController | null = null;
  #own: AbortController | null = null;

  //? The app's WebView belongs to no domain a passkey is made for, and there it needs the platform's own sheet.
  static isSupported() {
    return !isNativeShell() && window.isSecureContext && typeof window.PublicKeyCredential === "function";
  }

  async create({
    challenge,
    user,
    excludeCredentials = [],
    ...options
  }: PublicKeyCredentialCreationOptionsJSON): Promise<PasskeyCreation | null> {
    const publicKey = {
      ...options,
      challenge: PasskeyCeremony.#bytesOf(challenge),
      user: { ...user, id: PasskeyCeremony.#bytesOf(user.id) },
      excludeCredentials: PasskeyCeremony.#descriptorsOf(excludeCredentials),
    } as PublicKeyCredentialCreationOptions;
    const { signal } = this.#begin();
    const credential = await PasskeyCeremony.#ask(() => navigator.credentials.create({ publicKey, signal }));
    if (!credential) return null;
    const response = credential.response as AuthenticatorAttestationResponse;
    return PasskeyCeremony.#answerOf(credential, {
      clientDataJSON: PasskeyCeremony.#textOf(response.clientDataJSON),
      attestationObject: PasskeyCeremony.#textOf(response.attestationObject),
      transports: response.getTransports?.() ?? [],
    });
  }

  async get(
    { challenge, allowCredentials = [], ...options }: PublicKeyCredentialRequestOptionsJSON,
    { autofill = false }: { autofill?: boolean } = {},
  ): Promise<PasskeyAssertion | null> {
    const publicKey = {
      ...options,
      challenge: PasskeyCeremony.#bytesOf(challenge),
      allowCredentials: PasskeyCeremony.#descriptorsOf(allowCredentials),
    } as PublicKeyCredentialRequestOptions;
    const { signal } = this.#begin();
    if (autofill && !(await PasskeyCeremony.#canAutofill())) return null;
    if (signal.aborted) return null;
    const mediation = autofill ? "conditional" : undefined;
    const credential = await PasskeyCeremony.#ask(() => navigator.credentials.get({ publicKey, signal, mediation }));
    if (!credential) return null;
    const response = credential.response as AuthenticatorAssertionResponse;
    return PasskeyCeremony.#answerOf(credential, {
      clientDataJSON: PasskeyCeremony.#textOf(response.clientDataJSON),
      authenticatorData: PasskeyCeremony.#textOf(response.authenticatorData),
      signature: PasskeyCeremony.#textOf(response.signature),
      userHandle: response.userHandle ? PasskeyCeremony.#textOf(response.userHandle) : null,
    });
  }

  cancel() {
    this.#own?.abort();
  }

  #begin() {
    PasskeyCeremony.#pending?.abort();
    this.#own = new AbortController();
    PasskeyCeremony.#pending = this.#own;
    return this.#own;
  }

  static async #canAutofill() {
    return !!(await PublicKeyCredential.isConditionalMediationAvailable?.().catch(() => false));
  }

  //? A browser answers a person who closed its sheet, one who waited too long and a page that may not ask all alike.
  static async #ask(ask: () => Promise<Credential | null>) {
    try {
      return (await ask()) as PublicKeyCredential | null;
    } catch (cause) {
      const { name, message } = cause as DOMException;
      if (name === "NotAllowedError" || name === "AbortError") return null;
      if (name === "InvalidStateError")
        throw new WebkitError("passkeyHeldHere", "this device already holds one of the account's passkeys", { cause });
      throw new WebkitError("passkeyFailed", `the browser could not use a passkey: ${message}`, { cause });
    }
  }

  static #answerOf<Response>(credential: PublicKeyCredential, response: Response): PasskeyAnswer<Response> {
    const { id, rawId, type } = credential;
    return {
      id,
      rawId: PasskeyCeremony.#textOf(rawId),
      type,
      clientExtensionResults: credential.getClientExtensionResults(),
      response,
    };
  }

  static #descriptorsOf(credentials: PublicKeyCredentialDescriptorJSON[]) {
    return credentials.map((credential) => ({ ...credential, id: PasskeyCeremony.#bytesOf(credential.id) }));
  }

  static #bytesOf(text: string) {
    return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
  }

  static #textOf(buffer: ArrayBuffer) {
    const binary = Array.from(new Uint8Array(buffer), (byte) => String.fromCharCode(byte)).join("");
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }
}
