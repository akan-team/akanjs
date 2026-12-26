import { csrLocation, Translator } from "akanjs/client";
import { app } from "akanjs/client/native";
import { shellBoot } from "../base/shellBoot";
import { isFailedScript } from "../client/goneChunk";
import { pageLocale } from "../client/makePageProto";

/**
 * An app whose package was upgraded while it runs. The scripts of the pages it has not opened yet are gone, and the
 * ones in their place belong to a shell and a host that start with them: a restart brings them, and no reload does.
 */
export class AppRestart {
  static #askedAt: string | null = null;

  /** Whether `error` may come of an upgrade, which the app is then asked about. */
  static mayNeed(error: unknown): boolean {
    return !!shellBoot()?.app?.packagedAs && isFailedScript(error);
  }

  static async isNeeded(error: unknown): Promise<boolean> {
    if (!AppRestart.mayNeed(error)) return false;
    const info = await app.getInfo().catch(() => null);
    return !!info?.replacedBy;
  }

  static get isUnattended(): boolean {
    return !!shellBoot()?.unattended;
  }

  static now() {
    //? An app's capabilities may refuse `relaunch`; the new pages over the old shell are then the best there is.
    void app.relaunch().catch(() => csrLocation.reload());
  }

  /** For a piece the page on screen loads late, which leaves no notice in its place: asked once at each address. */
  static async offer(error: unknown) {
    if (!(await AppRestart.isNeeded(error))) return;
    if (AppRestart.isUnattended) return AppRestart.now();
    if (AppRestart.#askedAt === csrLocation.pathname) return;
    AppRestart.#askedAt = csrLocation.pathname;
    if (window.confirm(Translator.translateByLocale(pageLocale(), "base.appReplaced"))) AppRestart.now();
  }
}
