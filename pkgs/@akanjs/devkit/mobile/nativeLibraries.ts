import type { App } from "../command";
import { getMobileTargets } from "./mobileTarget";
import { NativeApi, type NativeBuildApiModule } from "./nativeApi";
import { NativeApp } from "./nativeApp";

export type NativeLockReport = Awaited<ReturnType<NativeBuildApiModule["lockLibraries"]>>;

/** The outside libraries of an app's native plugins, pinned for all its targets in `native/native.lock.json`. */
export class NativeLibraries {
  static async lock(app: App, { check = false }: { check?: boolean } = {}): Promise<NativeLockReport> {
    const targets = (await getMobileTargets(app)).filter(
      ({ config: { appId } }) => typeof appId === "string" || appId.android || appId.default,
    );
    const [api, ...built] = await Promise.all([
      NativeApi.load(app.cwdPath),
      ...targets.map((target) => new NativeApp(app, target).config({ platform: "android", stageBin: false })),
    ]);
    return await api.lockLibraries({ appDir: app.cwdPath, configs: built.map(({ config }) => config), check });
  }
}
