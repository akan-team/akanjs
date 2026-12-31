import { App, command, type CommandBuilderContext, Sys } from "@akanjs/devkit/command";
import { MOBILE_ENVS } from "@akanjs/devkit/mobile";
import {
  allowLocalOption,
  nativeTargetOption,
  notarizeDesc,
  publicEnvOption,
  releaseEnvOption,
  signDesc,
  writeOption,
} from "../application/commandOptions";
import { NativeScript } from "./native.script";

const deviceOption = {
  desc: "simulator, emulator or device to run on: its id or name (e.g. 'iPhone 17' or 'Pixel_10')",
  default: "",
};
const teamOption = { flag: "T", desc: "Apple team id the signing is narrowed to", default: "" };
const buildEnvOption = { enum: MOBILE_ENVS, desc: "backend environment", default: "debug" } as const;
const startEnvOption = {
  enum: MOBILE_ENVS,
  desc: "backend environment of a --release build; a dev build follows `akan start`, which keeps its own",
  default: "local",
} as const;
type NativeBuilderContext = CommandBuilderContext<[typeof NativeScript]>;

const nativeBuildTargets = ({ public: target }: NativeBuilderContext) => ({
  buildIos: target({ needsInstall: true, short: true, desc: "Build the iOS app on the native runtime" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, buildEnvOption)
    .option("debug", Boolean, { desc: "debug build instead of release", default: false })
    .option("write", Boolean, writeOption)
    .option("publicEnv", String, publicEnvOption("the build"))
    .exec(async function (app, target, env, debug, write, publicEnv) {
      await this.nativeScript.buildIos(app, {
        target,
        env,
        profile: debug ? "debug" : "release",
        write,
        ...(publicEnv ? { publicEnv } : {}),
      });
    }),
  buildAndroid: target({ needsInstall: true, short: true, desc: "Build the Android app (apk) on the native runtime" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, buildEnvOption)
    .option("debug", Boolean, { desc: "debug build instead of release", default: false })
    .option("write", Boolean, writeOption)
    .option("publicEnv", String, publicEnvOption("the build"))
    .exec(async function (app, target, env, debug, write, publicEnv) {
      await this.nativeScript.buildAndroid(app, {
        target,
        env,
        profile: debug ? "debug" : "release",
        write,
        ...(publicEnv ? { publicEnv } : {}),
      });
    }),
  buildDesktop: target({
    needsInstall: true,
    short: true,
    desc: "Build the desktop app for this computer (macOS, Windows or Linux)",
  })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, buildEnvOption)
    .option("debug", Boolean, { desc: "debug build instead of release", default: false })
    .option("installer", Boolean, {
      desc: "also what a person downloads: a Windows setup program (NSIS, /S for silent), a macOS dmg, a Linux AppImage and a tar.gz whose install.sh installs for the user",
      default: false,
    })
    .option("package", String, {
      desc: "also a package that the next one updates, not the app itself: deb for Debian and Ubuntu (on Linux), pkg for a Mac's device management (on macOS), msix for the Microsoft Store and a PC's device management (on Windows)",
      enum: ["deb", "pkg", "msix"] as const,
      nullable: true,
    })
    .option("arch", String, {
      desc: "the CPU the app runs on, arm64 or x64 of this OS (default this computer's); a macOS app is arm64 only",
      enum: ["arm64", "x64"] as const,
      nullable: true,
    })
    .option("sign", Boolean, { desc: signDesc, default: false })
    .option("notarize", Boolean, { desc: notarizeDesc, default: false })
    .option("write", Boolean, writeOption)
    .option("publicEnv", String, publicEnvOption("the build"))
    .exec(async function (app, target, env, debug, installer, packageAs, arch, sign, notarize, write, publicEnv) {
      await this.nativeScript.buildDesktop(app, {
        target,
        env,
        profile: debug ? "debug" : "release",
        installer,
        write,
        ...(sign ? { sign } : {}),
        ...(notarize ? { notarize } : {}),
        ...(packageAs ? { packageAs } : {}),
        ...(arch ? { arch } : {}),
        ...(publicEnv ? { publicEnv } : {}),
      });
    }),
});

const startTargets = ({ public: target }: NativeBuilderContext) => ({
  startIos: target({
    needsInstall: true,
    short: true,
    desc: "Run the iOS app in a simulator or on an iPhone, following `akan start`",
  })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, startEnvOption)
    .option("release", Boolean, { desc: "run a release build of its own bundle instead", default: false })
    .option("device", String, deviceOption)
    .option("team", String, teamOption)
    .option("write", Boolean, writeOption)
    .exec(async function (app, target, env, release, device, team, write) {
      await this.nativeScript.startIos(app, {
        target,
        env,
        operation: release ? "release" : "local",
        device: device || undefined,
        teamId: team || undefined,
        write,
      });
    }),
  startAndroid: target({
    needsInstall: true,
    short: true,
    desc: "Run the Android app in an emulator or on a device, following `akan start`",
  })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, startEnvOption)
    .option("release", Boolean, { desc: "run a release build of its own bundle instead", default: false })
    .option("device", String, deviceOption)
    .option("write", Boolean, writeOption)
    .exec(async function (app, target, env, release, device, write) {
      await this.nativeScript.startAndroid(app, {
        target,
        env,
        operation: release ? "release" : "local",
        device: device || undefined,
        write,
      });
    }),
  startDesktop: target({
    needsInstall: true,
    short: true,
    desc: "Run the desktop app on this computer (macOS, Windows or Linux), following `akan start`",
  })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, startEnvOption)
    .option("release", Boolean, { desc: "run a release build of its own bundle instead", default: false })
    .option("write", Boolean, writeOption)
    .exec(async function (app, target, env, release, write) {
      await this.nativeScript.startDesktop(app, {
        target,
        env,
        operation: release ? "release" : "local",
        write,
      });
    }),
});

const releaseTargets = ({ public: target }: NativeBuilderContext) => ({
  releaseIos: target({ needsInstall: true, desc: "Build and sign the iOS app for the App Store (.ipa)" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("team", String, teamOption)
    .option("adHoc", Boolean, { desc: "sign with an ad-hoc profile instead of app-store", default: false })
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("release"))
    .option("publicEnv", String, publicEnvOption("the release"))
    .exec(async function (app, target, env, team, adHoc, write, allowLocalRelease, publicEnv) {
      await this.nativeScript.releaseIos(app, {
        target,
        env,
        teamId: team || undefined,
        adHoc,
        write,
        allowLocalRelease,
        publicEnv: publicEnv ?? undefined,
      });
    }),
  releaseAndroid: target({
    needsInstall: true,
    desc: "Build and sign the Android app for the Play Store (aab, or apk)",
  })
    .with(App)
    .option("assembleType", String, { enum: ["aab", "apk"], default: "aab" })
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("release"))
    .option("publicEnv", String, publicEnvOption("the release"))
    .exec(async function (app, assembleType, target, env, write, allowLocalRelease, publicEnv) {
      await this.nativeScript.releaseAndroid(app, assembleType, {
        target,
        env,
        write,
        allowLocalRelease,
        publicEnv: publicEnv ?? undefined,
      });
    }),
});

const auditOption = {
  desc: "ask osv.dev about known vulnerabilities, which sends it the libraries' names and versions; also native.audit",
  default: true,
} as const;

const lockTargets = ({ public: target }: NativeBuilderContext) => ({
  addNativeLibrary: target({
    desc: "Give a native plugin of an app or library an outside Android or iOS library, and lock it",
  })
    .arg("library", String, {
      desc: "group:artifact:version on Maven, https://<repository>@version for a Swift package, or an XCFramework's https .zip",
    })
    .with(Sys)
    .option("plugin", String, {
      desc: "the plugin in native/ that calls it, made when missing (default: named after the library)",
      nullable: true,
    })
    .option("repository", String, {
      desc: "https address of the vendor's Maven repository, for a library that Google's and Maven Central lack",
      nullable: true,
    })
    .option("product", String, { flag: "P", desc: "what the plugin links of a Swift package", nullable: true })
    .option("audit", Boolean, auditOption)
    .exec(async function (library, sys, plugin, repository, product, audit) {
      await this.nativeScript.addNativeLibrary(sys, library, {
        ...(plugin ? { plugin } : {}),
        ...(repository ? { repository } : {}),
        ...(product ? { product } : {}),
        audit,
      });
    }),
  lockNative: target({
    desc: "Pin the Android and iOS libraries the app's native plugins bring (native/native.lock.json)",
  })
    .with(App)
    .option("check", Boolean, { desc: "only say whether the lock is right, and exit with 3 when not", default: false })
    .option("audit", Boolean, auditOption)
    .option("acceptSigner", Boolean, {
      flag: "S",
      desc: "take an iOS framework that another company signed than the locked one",
      default: false,
    })
    .exec(async function (app, check, audit, acceptSigner) {
      await this.nativeScript.lockNative(app, { check, audit, acceptSigner });
    }),
});

export class NativeCommand extends command("native", [NativeScript], (context) => ({
  ...nativeBuildTargets(context),
  ...startTargets(context),
  ...releaseTargets(context),
  ...lockTargets(context),
})) {}
