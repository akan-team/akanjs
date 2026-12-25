import { msg } from "@libs/shared/client";
import { safeRedirectPath } from "@libs/shared/common";
import { saveRefreshToken } from "@libs/shared/webkit";
import { router, setAuth } from "akanjs/client";
import { store } from "akanjs/store";

import * as cnst from "../cnst";
import type { RootStore } from "../st";
import { fetch, sig } from "../useClient";

export interface PasskeySignin {
  ticket: string;
  answer: unknown;
  redirect: string;
  replace?: boolean;
}

export class PasskeyStore extends store(sig.passkey, () => ({
  // state
  passkeyAdding: false,
  passkeyPrompt: null as cnst.PasskeyPrompt | null,
  passkeySigninPrompt: null as cnst.PasskeyPrompt | null, // null until asked; without a ticket where passkeys are off
})) {
  // action
  static silent = ["startPasskeySignin"] satisfies (keyof PasskeyStore)[];
  async startPasskey(password: string | null = null) {
    try {
      this.set({ passkeyPrompt: await fetch.startPasskey(password) });
    } catch (error) {
      if (!password) this.set({ passkeyAdding: false });
      throw error;
    }
  }
  async addPasskey(ticket: string, answer: unknown) {
    this.set({ passkeyPrompt: null });
    await fetch.addPasskey(ticket, answer);
    this.set({ passkeyAdding: false });
    msg.success("passkey.addSuccess");
    await this.refreshPasskeyInSelf();
  }
  async startPasskeySignin() {
    this.set({ passkeySigninPrompt: (await fetch.startPasskeySignin()) ?? new cnst.PasskeyPrompt() });
  }
  async signinWithPasskey({ ticket, answer, redirect, replace }: PasskeySignin) {
    this.set({ passkeySigninPrompt: null });
    const accessToken = await fetch.signinWithPasskey(ticket, answer);
    setAuth(accessToken);
    await saveRefreshToken("user", accessToken.refreshToken);
    await (this as unknown as RootStore).getSelf(accessToken);
    if (replace) router.replace(safeRedirectPath(redirect));
    else router.push(safeRedirectPath(redirect));
  }
}
