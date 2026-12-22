import { type App, assertPromptable, script, select } from "@akanjs/devkit/command";
import { getMobileTargetChoices } from "@akanjs/devkit/mobile";
import { assertReleaseEnv, type MobileReleaseGate, type MobileWriteOptions } from "../native/releaseGate";
import {
  type MobilePublishOptions,
  type MobileUpdatePackOptions,
  UpdateRunner,
} from "./update.runner";
import type { UpdatePlatform } from "./updatePlatform";
import type { DesktopUpdatePackOptions } from "./updateRelease";

export class UpdateScript extends script("update", [UpdateRunner]) {
  async packUpdate(
    app: App,
    platform: "ios" | "android",
    {
      write = true,
      allowLocalRelease = false,
      ...options
    }: MobileUpdatePackOptions & MobileWriteOptions & MobileReleaseGate = {},
  ) {
    await app.scanSync({ write });
    assertReleaseEnv("packUpdate", options.env ?? "main", allowLocalRelease);
    return await this.updateRunner.packUpdate(app, platform, options);
  }
  async packAppUpdate(
    app: App,
    {
      write = true,
      allowLocalRelease = false,
      ...options
    }: DesktopUpdatePackOptions & MobileWriteOptions & MobileReleaseGate = {},
  ) {
    await app.scanSync({ write });
    assertReleaseEnv("packUpdate", options.env ?? "main", allowLocalRelease);
    return await this.updateRunner.packAppUpdate(app, options);
  }
  async updateKeygen(app: App, platform: "desktop" | "android" | "ios", { target }: { target?: string } = {}) {
    await this.updateRunner.updateKeygen(app, platform, target);
  }
  async publishUpdate(
    app: App,
    platform: UpdatePlatform,
    {
      write = true,
      allowLocalRelease = false,
      ...options
    }: MobilePublishOptions & MobileWriteOptions & MobileReleaseGate = {},
  ) {
    await app.scanSync({ write });
    if (!options.pack) assertReleaseEnv("publishUpdate", options.env ?? "main", allowLocalRelease);
    const target = options.target ?? (options.pack ? undefined : await UpdateScript.#askTarget(app));
    await this.updateRunner.publishUpdate(app, platform, {
      ...options,
      ...(target ? { target } : {}),
      allowLocalRelease,
    });
  }
  static async #askTarget(app: App) {
    const choices = await getMobileTargetChoices(app);
    if (choices.length < 2) return undefined;
    assertPromptable("Missing option '--target'", { choices });
    return await select({ message: "Select native target", choices: choices.map((value) => ({ name: value, value })) });
  }
}
