import { msg } from "@libs/shared/client";
import { passkeyPromptMinutes, safeRedirectPath } from "@libs/shared/common";
import { saveRefreshToken } from "@libs/shared/webkit";
import { dayjs } from "akanjs/base";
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
  passkeyPromptAt: dayjs(),
  passkeyRemoving: null as string | null, // the passkey the member is asked about
  passkeyRemovalAsks: null as cnst.PasskeyProof["value"] | null,
  passkeyNumOfUser: 0, // held by the member whose account the console has open
  passkeySigninPrompt: null as cnst.PasskeyPrompt | null, // null until asked; without a ticket where passkeys are off
})) {
  // action
  static silent = ["startPasskeySignin"] satisfies (keyof PasskeyStore)[];
  async startPasskey(password: string | null = null) {
    try {
      this.set({ passkeyPrompt: await fetch.startPasskey(password), passkeyPromptAt: dayjs() });
    } catch (error) {
      if (!password) this.set({ passkeyAdding: false });
      throw error;
    }
  }
  //? Asked by the clock on the wall as the button is pressed: a timer stands still while a laptop sleeps, and a device
  //? that makes a passkey from a prompt the server has dropped keeps one that never signs in.
  async renewPasskeyPrompt() {
    const { passkeyPromptAt } = this.get();
    if (dayjs().diff(passkeyPromptAt, "minute", true) > passkeyPromptMinutes) await this.startPasskey();
  }
  async addPasskey(ticket: string, answer: unknown) {
    try {
      await fetch.addPasskey(ticket, answer);
    } catch (error) {
      this.set({ passkeyPrompt: null });
      throw error;
    }
    this.set({ passkeyAdding: false, passkeyPrompt: null });
    msg.success("passkey.addSuccess");
    await this.refreshPasskeyInSelf();
  }
  async removePasskeyOfSelf(password: string | null = null) {
    const { passkeyRemoving } = this.get();
    if (!passkeyRemoving) return;
    const { asks } = await fetch.removePasskeyOfSelf(passkeyRemoving, password);
    if (asks) {
      this.set({ passkeyRemovalAsks: asks });
      return;
    }
    this.set({ passkeyRemoving: null });
    msg.success("passkey.removeSuccess");
    await this.refreshPasskeyInSelf();
  }
  async countPasskeysOfUser(userId: string) {
    this.set({ passkeyNumOfUser: 0 });
    const { count } = await fetch.passkeyInsightInUser(userId);
    this.set({ passkeyNumOfUser: count });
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
