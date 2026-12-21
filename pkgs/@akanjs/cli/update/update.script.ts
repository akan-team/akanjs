import { type App, script } from "@akanjs/devkit/command";
import { assertReleaseEnv, type MobileReleaseGate, type MobileWriteOptions } from "../native/releaseGate";
import { type MobilePublishOptions, type MobileUpdatePackOptions, UpdateRunner } from "./update.runner";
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
    platform: "desktop" | "android" | "ios",
    {
      write = true,
      allowLocalRelease = false,
      ...options
    }: MobilePublishOptions & MobileWriteOptions & MobileReleaseGate = {},
  ) {
    await app.scanSync({ write });
    if (!options.pack) assertReleaseEnv("publishUpdate", options.env ?? "main", allowLocalRelease);
    await this.updateRunner.publishUpdate(app, platform, { ...options, allowLocalRelease });
  }
}
