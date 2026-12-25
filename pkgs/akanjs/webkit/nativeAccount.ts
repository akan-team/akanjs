import { shellBoot } from "../base/shellBoot";
import { sessionOwner } from "../client/sessionIdentity";

/** Tells the shell who is signed in, for the plugins that keep something on the device for that person. */
export class NativeAccount {
  static listen() {
    if (!shellBoot()?.plugins?.account) return;
    //? Imported dynamically: a static import puts @akanjs/native/core on every web page.
    const loading = import("@akanjs/native/plugins/account");
    window.addEventListener("akan:auth", ({ detail: { signedOut } }) => {
      const owner = sessionOwner();
      void loading
        .then(({ account }) => account.set({ account: owner === "anon" ? null : owner, signedOut }))
        .catch((error: unknown) => reportError(error));
    });
  }
}
