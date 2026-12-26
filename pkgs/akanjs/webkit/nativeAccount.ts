import { shellBoot } from "../base/shellBoot";
import { isNativeShell } from "../client/nativeShell";
import { sessionOwner } from "../client/sessionIdentity";

//? Imported dynamically: a static import puts @akanjs/native/core on every web page.
const load = async () => (await import("@akanjs/native/plugins/account")).account;

/** Tells the shell who is signed in, for the plugins that keep something on the device for that person. */
export class NativeAccount {
  //? One load for all calls: two imports of a module settle in any order, and a sign-in could follow its own sign-out.
  static #plugin?: ReturnType<typeof load>;
  static #told: Promise<void> = Promise.resolve();

  /** An app calls it at its start, once it has read its token. */
  static listen() {
    if (shellBoot()?.plugins?.account) NativeAccount.#follow();
  }

  /** Settles once the shell knows who is signed in. A browser has none: its inbox is told until `signal` ends it. */
  static async told(signal: AbortSignal) {
    if (!isNativeShell()) NativeAccount.#follow(signal);
    await NativeAccount.#told;
  }

  static #follow(signal?: AbortSignal) {
    window.addEventListener("akan:auth", ({ detail: { signedOut } }) => NativeAccount.#tell(signedOut), { signal });
    NativeAccount.#tell();
  }

  static #tell(signedOut?: boolean) {
    const owner = sessionOwner();
    NativeAccount.#plugin ??= load();
    NativeAccount.#told = NativeAccount.#plugin
      .then((account) => account.set({ account: owner === "anon" ? null : owner, signedOut }))
      .catch((error: unknown) => reportError(error));
  }
}
