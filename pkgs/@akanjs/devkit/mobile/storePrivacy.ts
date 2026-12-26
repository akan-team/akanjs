import path from "node:path";
import type { App } from "../command";
import type { MobilePlatform } from "./mobileTarget";

/** What a store release sends that the store's privacy form asks for. */
export class StorePrivacy {
  //? developer.apple.com/app-store/app-privacy-details, support.google.com/googleplay/android-developer/answer/10787469
  static readonly #crashes: Record<MobilePlatform, string> = {
    ios: "Crash Data (Diagnostics) in App Store Connect's App Privacy",
    android: "Crash logs (App info and performance) in Play Console's Data safety form",
  };

  static async note(app: App, platform: MobilePlatform): Promise<string | null> {
    if (!(await StorePrivacy.#takesClientReports(app))) return null;
    return `${app.name} sends its crashes to your server (option.setClientReport). Declare ${StorePrivacy.#crashes[platform]}.`;
  }

  //? The server takes the last option that says something, and the app's own comes after its libraries'.
  static async #takesClientReports(app: App) {
    const scanInfo = app.getScanInfo({ allowEmpty: true }) ?? (await app.scan({ write: false }));
    const libs = scanInfo.getLibs().map((lib) => path.join(app.workspace.workspaceRoot, "libs", lib));
    const codes = await Promise.all([...libs, app.cwdPath].map(StorePrivacy.#optionCode));
    const said = codes.flatMap((code) => [...code.matchAll(/\.setClientReport\(\s*(false\b)?/g)]).at(-1);
    return !!said && !said[1];
  }

  static async #optionCode(this: void, root: string) {
    const file = Bun.file(path.join(root, "lib", "option.ts"));
    if (!(await file.exists())) return "";
    return new Bun.Transpiler({ loader: "ts" }).transformSync(await file.text());
  }
}
