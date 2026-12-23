import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import { runner } from "@akanjs/devkit/command";
import {
  type MobilePlatform,
  NativeApp,
  NativePublicEnv,
  resolveMobileTargets,
  UpdatePackFolder,
  UpdateUploader,
} from "@akanjs/devkit/mobile";
import { BuildLock } from "@akanjs/devkit/workspace/buildLock";
import type { MobilePublicEnvOptions, MobileSignOptions, MobileTargetOptions } from "../native/native.runner";
import { NativeStage, reportNativeBuild } from "../native/nativeStage";
import type { UpdatePlatform } from "./updatePlatform";
import {
  type DesktopUpdatePackOptions,
  packDesktopUpdate,
  printUpdateKeys,
  reportUpload,
  republishDesktopUpdate,
  signDesktopPack,
  writePackCompat,
} from "./updateRelease";

export interface MobileUpdatePackOptions extends MobileTargetOptions, MobilePublicEnvOptions {
  out?: string;
  /** The bundle.json of the store build the update is for; a bundle it cannot run fails the pack. */
  against?: string;
}
export interface MobilePublishOptions extends MobileTargetOptions, MobileSignOptions {
  /** The manifest to publish to; default the target's updates.channel, else the backend env it is built for. */
  channel?: string;
  /** s3://<bucket>/<prefix> the release goes to once it is published: its files, then its manifest. */
  upload?: string;
  /** Desktop: the CPU of the apps the release is for, which names its feed folder (`<os>-<arch>`). */
  arch?: "arm64" | "x64";
  /** keyIds of updates.publicKeys the release starts revoking, beside updates.revokedKeys and the channel's. */
  revoke?: string[];
  /** A release that revokes a key: apps compare it with their own build instead of the running release. */
  resetSequence?: boolean;
  /** Desktop: the bundle id of a release already published here, signed again as the newest instead of a build. */
  republish?: string;
  pack?: string;
}

export class UpdateRunner extends runner("update") {
  async packUpdate(
    app: App,
    platform: MobilePlatform,
    { target, env = "main", out, against, publicEnv }: MobileUpdatePackOptions,
  ) {
    const targets = await resolveMobileTargets(app, target);
    const [mobileTarget] = targets;
    if (!mobileTarget || targets.length > 1)
      throw new Error("pack-update packs one native target at a time; pass --target <name>.");
    const nativeApp = new NativeApp(app, mobileTarget, env);
    //? Before the web build: a pack failing anywhere leaves push-update --pack no record of the previous one to ship.
    await UpdatePackFolder.clear(path.resolve(out ?? path.join(nativeApp.updatesDir, platform)));
    //* The store build's own record when it has one: an update that inlines other values talks to another backend.
    const pinned = publicEnv
      ? await NativePublicEnv.load(publicEnv)
      : against
        ? await NativePublicEnv.recordedIn(against)
        : null;
    const { pack } = await BuildLock.run(app, async () => {
      await NativeStage.buildCsr(app, env, undefined, pinned);
      return await nativeApp.packUpdate(platform, { out });
    });
    app.logger.info(
      `packed ${mobileTarget.name} ${platform} for channel '${pack.channel}' to ${pack.out}: ${pack.files} files, ${(pack.size / 1024).toFixed(0)} KiB, native API ${pack.nativeApi}`,
    );
    if (against) await writePackCompat(app, pack, against);
    await UpdatePackFolder.write(pack);
    const verdict = UpdatePackFolder.storeBuildVerdict(pack);
    if (verdict) throw verdict;
    if (pack.compat) app.logger.info(`runs in the store build of ${against}`);
    return pack;
  }

  async packAppUpdate(app: App, options: DesktopUpdatePackOptions) {
    return await packDesktopUpdate(app, options, async (platform, mobileTarget, env) => {
      const carried = await NativeStage.stage(app, platform, [mobileTarget], env, options.arch);
      return NativeStage.carriesServer(mobileTarget, platform) ? carried : undefined;
    });
  }

  async updateKeygen(app: App, platform: "desktop" | "android" | "ios", target?: string) {
    await printUpdateKeys(app, platform, target);
  }

  async publishUpdate(
    app: App,
    platform: UpdatePlatform,
    {
      target,
      env: given,
      channel,
      upload,
      arch,
      sign = false,
      notarize = false,
      revoke,
      resetSequence,
      republish,
      pack,
      allowLocalRelease,
    }: MobilePublishOptions & { allowLocalRelease?: boolean } = {},
  ) {
    const phone = platform === "ios" || platform === "android";
    if (pack) {
      if (phone)
        throw new Error(`--pack signs a desktop app's pack; a phone's goes up with \`akan push-update --pack\`.`);
      if (sign || notarize || republish)
        throw new Error(
          "--pack signs an app built and code-signed elsewhere: --sign, --notarize and --republish do not go with it.",
        );
      const uploader = upload ? UpdateUploader.forTarget(upload) : null;
      const os = platform === "desktop" ? undefined : platform;
      const signing = { platform: os, target, env: given, arch, channel, revoke, resetSequence, allowLocalRelease };
      await signDesktopPack(app, pack, signing, { uploader, upload });
      return;
    }
    const env = given ?? "main";
    if (arch && phone) throw new Error(`--arch picks a desktop release's CPU; ${platform} publishes its web bundle.`);
    if (republish && phone)
      throw new Error(`--republish signs a desktop release again; ${platform} publishes its web bundle from a build.`);
    const targets = await resolveMobileTargets(app, target);
    //? One prefix holds one target's feed: two targets there would overwrite each other's manifests.
    if (upload && targets.length > 1)
      throw new Error(
        `--upload takes one target's release; name it with --target (${targets.map(({ name }) => name).join(", ")}).`,
      );
    const uploader = upload ? UpdateUploader.forTarget(upload) : null;
    const nativePlatform = platform === "desktop" ? NativeApp.desktopPlatform() : platform;
    if (arch === "x64" && nativePlatform === "macos")
      throw new Error("A macOS app is built for Apple silicon (arm64) only.");
    if (!phone && !republish && nativePlatform !== NativeApp.desktopPlatform())
      throw new Error(
        `A ${nativePlatform} app is built on ${nativePlatform}, and this computer is ${NativeApp.desktopPlatform()}: sign one built there with --pack, or a published one again with --republish.`,
      );
    if (republish && nativePlatform !== "ios" && nativePlatform !== "android") {
      if (sign || notarize) throw new Error("--republish builds nothing: --sign and --notarize sign a build's app.");
      //? Every macOS release is arm64, whatever CPU signs it again.
      const cpu = arch ?? (platform === "macos" ? "arm64" : undefined);
      const release = { bundle: republish, channel, arch: cpu, revoke, resetSequence };
      await republishDesktopUpdate(app, targets, env, nativePlatform, release, { uploader, upload });
      return;
    }
    //? Every target before anything builds: one refused after the build would leave the targets before it published.
    for (const mobileTarget of targets)
      await new NativeApp(app, mobileTarget, env).assertPublishable(nativePlatform, {
        server: NativeStage.carriesServer(mobileTarget, nativePlatform),
        ...(channel ? { channel } : {}),
        ...(arch ? { arch } : {}),
        revoke,
        resetSequence,
      });
    await BuildLock.run(app, async () => {
      const carried = await NativeStage.stage(app, nativePlatform, targets, env, arch);
      for (const mobileTarget of targets) {
        const nativeApp = new NativeApp(app, mobileTarget, env);
        const published = await nativeApp.publishUpdate(nativePlatform, {
          ...(channel ? { channel } : {}),
          ...(arch ? { arch } : {}),
          sign,
          notarize,
          revoke,
          resetSequence,
          ...(carried && NativeStage.carriesServer(mobileTarget, nativePlatform) ? { server: carried } : {}),
        });
        reportNativeBuild(app, mobileTarget, env, published.build);
        app.log(
          `${app.name}/${mobileTarget.name} ${published.bundle}: ${published.dir}/${published.channel}.json, ${published.files} files, ${Math.round(published.size / 1024)} KiB`,
        );
        await reportUpload(app, nativeApp, mobileTarget, published, { uploader, upload });
      }
    });
  }
}
