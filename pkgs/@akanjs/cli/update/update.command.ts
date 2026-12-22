import { App, command, type CommandBuilderContext } from "@akanjs/devkit/command";
import { type DesktopPlatform, MOBILE_ENVS } from "@akanjs/devkit/mobile";
import {
  allowLocalOption,
  nativeTargetOption,
  notarizeDesc,
  publicEnvOption,
  releaseEnvOption,
  signDesc,
  writeOption,
} from "../application/commandOptions";
import { UpdateScript } from "./update.script";
import type { UpdatePlatform } from "./updatePlatform";

const packUpdateDesc =
  "Pack an unsigned update for whoever holds the update key: a phone's web bundle, or with --platform desktop this OS's app as an archive; records it in <out>/pack.json. Exits 2 when --against needs a new store build, 1 on any other failure";

type UpdateBuilderContext = CommandBuilderContext<[typeof UpdateScript]>;

const packTargets = ({ public: target }: UpdateBuilderContext) => ({
  packUpdate: target({ desc: packUpdateDesc, usageExitCode: 1 })
    .with(App)
    .option("platform", String, {
      enum: ["ios", "android", "desktop", "macos", "windows", "linux"],
      desc: "the app it updates; desktop is this computer's OS, and macos, windows and linux are refused on any other",
    })
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("out", String, {
      desc: "output folder (default: dist/native/<app>/<target>/updates/<platform>, a desktop's <os>-<arch>)",
      nullable: true,
    })
    .option("against", String, {
      desc: "phones: bundle.json of the store build it must run in; fails when it needs a new one",
      nullable: true,
    })
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("packing"))
    .option("publicEnv", String, publicEnvOption("the update (default: what --against recorded)"))
    .option("arch", String, {
      flag: "c",
      desc: "desktop: the CPU of the apps it updates, arm64 or x64 of this OS (default this computer's)",
      enum: ["arm64", "x64"] as const,
      nullable: true,
    })
    .option("sign", Boolean, {
      desc: `desktop: ${signDesc}; a signed app takes only a release signed the same way`,
      default: false,
    })
    .option("notarize", Boolean, { desc: notarizeDesc, default: false })
    .option("previous", String, {
      flag: "f",
      desc: "desktop: the archive of the release the channel has now (<tar sha256>.tar.gz, a path or a URL of the feed); the pack then carries the delta from it",
      nullable: true,
    })
    .exec(
      async function (
        app,
        platform,
        target,
        env,
        out,
        against,
        write,
        allowLocalRelease,
        publicEnv,
        arch,
        sign,
        notarize,
        previous,
      ) {
        if (platform !== "ios" && platform !== "android") {
          if (against || publicEnv)
            throw new Error(
              "--against and --public-env compare a phone's web bundle with its store build; a desktop app is packed whole.",
            );
          await this.updateScript.packAppUpdate(app, {
            target,
            env,
            ...(platform === "desktop" ? {} : { os: platform as DesktopPlatform }),
            ...(out ? { out } : {}),
            ...(arch ? { arch } : {}),
            ...(sign ? { sign } : {}),
            ...(notarize ? { notarize } : {}),
            ...(previous ? { previous } : {}),
            write,
            allowLocalRelease,
          });
          return;
        }
        if (arch || sign || notarize || previous)
          throw new Error(
            `--arch, --sign, --notarize and --previous pack a desktop app; ${platform} packs its web bundle.`,
          );
        await this.updateScript.packUpdate(app, platform, {
          target,
          env,
          out: out ?? undefined,
          against: against ?? undefined,
          write,
          allowLocalRelease,
          publicEnv: publicEnv ?? undefined,
        });
      },
    ),
});

const updateTargets = ({ public: target }: UpdateBuilderContext) => ({
  updateKeygen: target({ desc: "Make (once) the key an app's update releases are signed with; print its public key" })
    .with(App)
    .option("platform", String, {
      enum: ["desktop", "android", "ios"],
      default: "desktop",
      desc: "the platform whose app id the key signs for (an appId may differ per platform)",
    })
    .option("target", String, nativeTargetOption)
    .exec(async function (app, platform, target) {
      await this.updateScript.updateKeygen(app, platform as "desktop" | "android" | "ios", { target });
    }),
  publishUpdate: target({
    desc: "Build and sign an update release installed apps take (desktop, android or ios), sign a desktop pack built elsewhere with --pack, or with --republish sign an earlier desktop release again",
  })
    .with(App)
    .option("platform", String, {
      enum: ["desktop", "macos", "windows", "linux", "android", "ios"],
      default: "desktop",
      desc: "desktop is this computer's OS and CPU (with --pack, the pack's); macos, windows and linux name another computer's with --republish; android and ios publish the web bundle",
    })
    .option("target", String, {
      ...nativeTargetOption,
      desc: "native target name (a key of native.targets) or all (with --pack, the pack's)",
      nullable: true,
    })
    .option("env", String, {
      enum: MOBILE_ENVS,
      desc: "backend environment (default: main; with --pack, the pack's)",
      nullable: true,
    })
    .option("channel", String, {
      desc: "the manifest to publish to (default: the target's updates.channel, else --env)",
      nullable: true,
    })
    .option("upload", String, {
      desc: "s3://<bucket>/<prefix> the release goes to, its manifests last (credentials: S3_* or AWS_* env)",
      nullable: true,
    })
    .option("arch", String, {
      desc: "desktop: the CPU of the apps it updates, arm64 or x64 of this OS (default this computer's)",
      enum: ["arm64", "x64"] as const,
      nullable: true,
    })
    .option("sign", Boolean, {
      desc: `${signDesc}; a signed app takes only a release signed the same way`,
      default: false,
    })
    .option("notarize", Boolean, { desc: notarizeDesc, default: false })
    .option("revoke", String, {
      desc: "keyIds of updates.publicKeys this release starts revoking, comma-separated (update-keygen prints a key's); it is signed with a key listed after them",
      nullable: true,
    })
    .option("resetSequence", Boolean, {
      flag: "R",
      desc: "with --revoke, apps compare the release with their own build instead of the running release",
      default: false,
    })
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("release"))
    .option("republish", String, {
      flag: "b",
      desc: "desktop: the bundle id of a release this target published, signed again as the channel's newest with no build and no patch (a rollback); with --platform and --arch, any OS and CPU's",
      nullable: true,
    })
    .option("pack", String, {
      flag: "d",
      desc: "desktop: the folder `akan pack-update --platform desktop` wrote on another computer, its release signed here with this computer's update key and nothing built; --target, --env and --arch default to the pack's",
      nullable: true,
    })
    .exec(
      async function (
        app,
        platform,
        target,
        env,
        channel,
        upload,
        arch,
        sign,
        notarize,
        revoke,
        resetSequence,
        write,
        allowLocalRelease,
        republish,
        pack,
      ) {
        const revoked = revoke
          ?.split(",")
          .map((keyId) => keyId.trim())
          .filter(Boolean);
        await this.updateScript.publishUpdate(app, platform as UpdatePlatform, {
          ...(target ? { target } : {}),
          ...(env ? { env } : {}),
          ...(sign ? { sign } : {}),
          ...(notarize ? { notarize } : {}),
          ...(channel ? { channel } : {}),
          ...(upload ? { upload } : {}),
          ...(arch ? { arch } : {}),
          ...(revoked?.length ? { revoke: revoked } : {}),
          ...(resetSequence ? { resetSequence } : {}),
          ...(republish ? { republish } : {}),
          ...(pack ? { pack } : {}),
          write,
          allowLocalRelease,
        });
      },
    ),
});

export class UpdateCommand extends command("update", [UpdateScript], (context) => ({
  ...packTargets(context),
  ...updateTargets(context),
})) {}
