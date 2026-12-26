// akan-native build macos: a .app with the Bun runtime, the TAO/WRY dylib and the web app
// (docs/architecture.md §3.3, §8), with --installer a dmg of it (lib/dmg.ts), and with --package pkg a package for device
// management (macos-pkg.ts).
//
//   <Name>.app/Contents/
//     Info.plist
//     embedded.provisionprofile        with desktop.provisioningProfile and an Apple certificate
//     MacOS/<exe>                      bun build --compile (main + plugin host Worker)
//     Frameworks/libakan_native_desktop.dylib native/desktop (Rust cdylib)
//     Resources/app/                   index.html (+ init script tag) and static files
//     Resources/boot.json              platform, plugins, app info
//     Resources/env.runtime.json       replaceable runtime env (ENV-4)
//     Resources/shell.json, updates.json (platforms/desktop.ts)
//     Resources/server/                the carried server (desktop.server), its Mach-O files signed too

import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { binaryInfo } from "../lib/addons.ts";
import { withGroup } from "../lib/app-group.ts";
import { buildDmg } from "../lib/dmg.ts";
import { appleDocuments, documentTypes } from "../lib/documents.ts";
import { execOrThrow } from "../lib/exec.ts";
import { icns, iconArt, macosIconImage } from "../lib/icons.ts";
import type { Launched, LaunchOptions } from "../lib/launch.ts";
import { localNetworkPlist } from "../lib/local-network.ts";
import { CliError, dim, log } from "../lib/log.ts";
import { linkLibrary } from "../lib/macho.ts";
import { claimedEntitlements, embedProfile, readMacosProfile } from "../lib/macosprofile.ts";
import { INHERITED_SANDBOX, isProgram, sandboxEntitlements } from "../lib/macossandbox.ts";
import {
  appEntitlements,
  assessGatekeeper,
  codesign,
  notarize,
  type ResolvedMacosIdentity,
  staple,
  withMacosIdentity,
  writeEntitlements,
  zipForNotary,
} from "../lib/macossigning.ts";
import { fillValues } from "../lib/native-values.ts";
import { languagePlist, mergePlist } from "../lib/nativeconfig.ts";
import { permissionPlist } from "../lib/permissions.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { SigningError } from "../lib/prepare.ts";
import type { Project } from "../lib/project.ts";
import { devIdentity } from "../lib/signing.ts";
import { shipShell } from "../lib/symbols.ts";
import { compareVersions } from "../lib/toolchains.ts";
import { hostArch } from "../lib/updates.ts";
import {
  buildNativeLibrary,
  compileExecutable,
  folderSize,
  launchExecutable,
  markSandboxed,
  markWithoutProfile,
  NATIVE_LIB,
  requireHost,
  targetArch,
  writeDesktopResources,
} from "./desktop.ts";
import { embedMacosExtension, macosShare } from "./macos-extensions.ts";
import { buildPkg } from "./macos-pkg.ts";
import { launchThroughLaunchServices } from "./macosLaunch.ts";

/** An app's WKWebView is the system's, whatever Safari is installed: 15.4 is the first with iOS_MIN's WebKit (18.4). */
export const MACOS_MIN = "15.4";

const MACOS_OWNED_KEYS = [
  "CFBundleExecutable",
  "CFBundleIdentifier",
  "CFBundleName",
  "CFBundlePackageType",
  "CFBundleShortVersionString",
  "CFBundleVersion",
  "CFBundleInfoDictionaryVersion",
  "LSMinimumSystemVersion",
];

export async function buildMacos(ctx: BuildContext): Promise<string> {
  requireHost("macos");
  const { project, outDir } = ctx;
  const { config } = project;
  const sandbox = !!ctx.macos?.sandbox;
  if (sandbox && (ctx.macos?.dmg || ctx.macos?.pkg || ctx.macos?.notarize))
    throw new CliError("a build for the App Sandbox is one to try on this Mac: it takes no dmg, no .pkg and no notary");
  const profileFile = config.desktop.provisioningProfile;
  const profile = profileFile && ctx.macos?.signing ? await readMacosProfile(profileFile) : null;
  const lib = await buildNativeLibrary("macos", !ctx.dev, targetArch(ctx));

  const appPath = join(outDir, `${config.app.name}.app`);
  const contents = join(appPath, "Contents");
  const exe = config.app.fileName;
  rmSync(outDir, { recursive: true, force: true });
  for (const dir of ["MacOS", "Frameworks", "Resources"]) mkdirSync(join(contents, dir), { recursive: true });

  await compileExecutable(ctx, join(contents, "MacOS", exe));
  await shipShell(ctx, "macos", lib, join(contents, "Frameworks", NATIVE_LIB.macos));

  const resources = join(contents, "Resources");
  const entries = macosInfoPlistEntries(project);

  return withMacosIdentity(
    ctx.macos?.signing,
    async (identity) => {
      if (ctx.macos?.notarize && identity.kind !== "distribution")
        throw new SigningError(
          `notarization takes a Developer ID Application identity, and the build is signed with "${identity.name}"`,
        );
      if (ctx.macos?.notarize && ctx.dev) throw new SigningError("a debug build is never notarized: build a release");
      //? The hardened runtime and its entitlements only mean something under a certificate Apple issued.
      const team = identity.kind === "development" || identity.kind === "distribution";
      const share = await macosShare(ctx, identity);
      writeDesktopResources(ctx, resources, "macos", {
        signing: shellSigning(identity),
        ...(share ? { appGroup: share.appGroup } : {}),
      });
      if (!profile || !team) markWithoutProfile(join(resources, "boot.json"));

      if (sandbox) {
        markSandboxed(join(resources, "boot.json"));
        linkLibrary(join(contents, "MacOS", exe), `@executable_path/../Frameworks/${NATIVE_LIB.macos}`);
      }

      const art = iconArt(config);
      if (art) writeFileSync(join(resources, "AppIcon.icns"), icns(macosIconImage(art)));
      writeFileSync(join(contents, "Info.plist"), toPlist(macosAppInfo(project, !!art)));

      const asked = (config.native?.macos?.entitlements ?? {}) as Record<string, PlistValue>;
      const claimed = claimedEntitlements(asked, profile, { bundleId: config.app.id, identity });
      const own = share ? withGroup(claimed, share.appGroup) : claimed;
      log.step(`sign: ${identity.name}`);
      if (profile && team) embedProfile(contents, profile);
      else if (profileFile)
        log.info(dim("the provisioning profile stays out: only an app signed with an Apple certificate takes one"));
      // Extended attributes break signing (Tauri clears them too, QA1940). Inner code first, then the bundle (no --deep).
      await execOrThrow(["xattr", "-cr", appPath], { echo: false });
      for (const warning of newerThanTheApp(resources, carriedNativeCode(resources))) log.warn(warning);
      const gen = join(outDir, "gen");
      await signCarriedCode(identity, resources, { hardened: team, ...(sandbox ? { inherited: gen } : {}) });
      await codesign(identity, join(contents, "Frameworks", NATIVE_LIB.macos), { hardened: team });
      if (share) await embedMacosExtension(ctx, share.extension, { contents, minimumOs: MACOS_MIN, identity });
      const rights = team ? appEntitlements(entries, own) : own;
      const entitlements = sandbox
        ? writeEntitlements(gen, sandboxEntitlements(entries, rights))
        : team
          ? writeEntitlements(gen, rights)
          : undefined;
      const signBundle = async (bundle: string) => {
        await codesign(identity, bundle, { hardened: team, ...(entitlements ? { entitlements } : {}) });
        await execOrThrow(["/usr/bin/codesign", "--verify", "--deep", "--strict", bundle], { echo: false });
      };
      await signBundle(appPath);
      ctx.signedAs =
        identity.kind === "distribution" ? "distribution" : identity.kind === "development" ? "development" : "adhoc";
      if (identity.kind !== "distribution" && !ctx.dev)
        log.warn(
          "not signed with a Developer ID: Gatekeeper blocks this app once it is downloaded to another Mac (pass --sign with AKAN_NATIVE_MACOS_IDENTITY or AKAN_NATIVE_MACOS_CERTIFICATE set)",
        );

      //? Before the app is stapled: the ticket is of this copy's signature, and the package's copy has another.
      if (ctx.macos?.pkg)
        ctx.artifacts.push({ kind: "installer", path: await buildPkg(ctx, appPath, MACOS_MIN, signBundle) });

      const notarization = ctx.macos?.notarize;
      if (notarization) {
        const zip = join(outDir, "gen", `${config.app.fileName}-notarize.zip`);
        await zipForNotary(appPath, zip);
        await notarize(zip, notarization);
        rmSync(zip, { force: true });
        await staple(appPath);
        await assessGatekeeper(appPath, "execute");
      } else if (identity.kind === "distribution" && !ctx.dev)
        log.warn(
          "signed with a Developer ID but not notarized: Gatekeeper still blocks a downloaded copy (pass --notarize with AKAN_NATIVE_MACOS_NOTARY_PROFILE, or AKAN_NATIVE_MACOS_NOTARY_KEY + _KEY_ID, set)",
        );

      if (ctx.macos?.dmg) {
        const dmg = join(outDir, `${config.app.fileName}-${config.app.version}-${ctx.arch ?? hostArch()}.dmg`);
        log.step(`dmg: ${basename(dmg)}`);
        await buildDmg(appPath, dmg, config.app.name, join(outDir, "gen"), {
          layout: config.desktop.dmg,
          volumeIcon: join(resources, "AppIcon.icns"),
        });
        //? A disk image is signed with a timestamp but takes no runtime: it is not code that runs.
        if (identity.sign !== "-") await codesign(identity, dmg, { hardened: false, timestamp: team });
        if (notarization) {
          await notarize(dmg, notarization);
          await staple(dmg);
          await assessGatekeeper(dmg, "open");
        }
        ctx.artifacts.push({ kind: "installer", path: dmg });
      }
      const size = await folderSize(appPath);
      if (size) log.info(dim(`size ${size}`));
      return appPath;
    },
    async () => {
      // `akan-native signing setup`'s identity when there is one (a stable designated requirement: TCC grants
      // and Keychain items survive rebuilds), else ad-hoc. AKAN_NATIVE_SIGNING=adhoc forces ad-hoc.
      const dev = await devIdentity();
      return dev ? { sign: dev.hash, name: dev.name, kind: "identity" } : { sign: "-", name: "ad-hoc", kind: "adhoc" };
    },
  );
}

export function macosAppInfo(project: Pick<Project, "config" | "plugins">, icon: boolean): Record<string, PlistValue> {
  const { app, deepLinks, incoming } = project.config;
  return {
    ...languagePlist(app.locales),
    CFBundleExecutable: app.fileName,
    CFBundleIdentifier: app.id,
    CFBundleName: app.name,
    CFBundleDisplayName: app.name,
    CFBundlePackageType: "APPL",
    CFBundleShortVersionString: app.version,
    CFBundleVersion: String(app.build),
    CFBundleInfoDictionaryVersion: "6.0",
    LSMinimumSystemVersion: MACOS_MIN,
    NSHighResolutionCapable: true,
    NSSupportsAutomaticGraphicsSwitching: true,
    ...(icon ? { CFBundleIconFile: "AppIcon" } : {}),
    ...(deepLinks.schemes.length
      ? { CFBundleURLTypes: [{ CFBundleURLName: app.id, CFBundleURLSchemes: deepLinks.schemes }] }
      : {}),
    ...appleDocuments(documentTypes(incoming?.documents), app.id, "macos"),
    ...macosInfoPlistEntries(project),
  };
}

/** shell.json `signing`: secure-storage keeps its items in-process only under a team's signature. */
/** The usage texts of the plugins and app permissions, with usageDescriptions' texts, then native.macos.infoPlist. */
export function macosInfoPlistEntries({
  config,
  plugins,
}: Pick<Project, "config" | "plugins">): Record<string, PlistValue> {
  const usage: Record<string, PlistValue> = {};
  for (const { manifest } of plugins)
    Object.assign(
      usage,
      fillValues(manifest.macos?.infoPlist ?? {}, config.native?.values ?? {}, `plugin ${manifest.id}`),
    );
  Object.assign(
    usage,
    permissionPlist(config.permissions, "macos", config.app.name), // C8
    localNetworkPlist(config.localNetwork, config.app.name),
  );
  for (const key of Object.keys(usage)) if (config.usageDescriptions[key]) usage[key] = config.usageDescriptions[key]!;
  const app = (config.native?.macos?.infoPlist ?? {}) as Record<string, PlistValue>;
  return mergePlist(
    [{ who: "akan-native", values: usage }],
    { who: "the app (native.macos.infoPlist)", values: app },
    MACOS_OWNED_KEYS,
  );
}

function shellSigning(identity: ResolvedMacosIdentity): "team" | "identity" | "adhoc" {
  if (identity.kind === "development" || identity.kind === "distribution") return "team";
  return identity.kind === "identity" ? "identity" : "adhoc";
}

/**
 * Mach-O files the app carries in its server and its `bin`, whatever their names (native addons, executables, a
 * package's own executable): nested code the bundle's signature does not sign.
 */
export function carriedNativeCode(resources: string): string[] {
  return ["server", "bin"].flatMap((folder) => {
    const dir = join(resources, folder);
    if (!existsSync(dir)) return [];
    return (readdirSync(dir, { recursive: true }) as string[])
      .filter((file) => !/\.(c?js|mjs|ts|json|map|md|txt|html|css)$/i.test(file))
      .map((file) => join(dir, file))
      .filter(isMachO);
  });
}

/** The carried files built for a later macOS than the app opens on, which clang does unless it is told the version. */
export function newerThanTheApp(resources: string, files: string[]): string[] {
  return files.flatMap((file) => {
    const needs = binaryInfo(readFileSync(file))?.minimumOs;
    return needs && compareVersions(needs, MACOS_MIN) > 0
      ? [
          `${relative(resources, file)} is built for macOS ${needs} and later, and the app opens from ${MACOS_MIN}: build it with MACOSX_DEPLOYMENT_TARGET=${MACOS_MIN}`,
        ]
      : [];
  });
}

/** Signs what the app carries. In the sandbox (`inherited`: where its rights are written) a program runs as part of the app. */
export async function signCarriedCode(
  identity: ResolvedMacosIdentity,
  resources: string,
  { hardened, inherited }: { hardened: boolean; inherited?: string },
): Promise<void> {
  const rights = inherited && writeEntitlements(inherited, INHERITED_SANDBOX, "inherited.plist");
  for (const file of carriedNativeCode(resources))
    await codesign(identity, file, { hardened, ...(rights && isProgram(file) ? { entitlements: rights } : {}) });
}

function isMachO(file: string): boolean {
  if (!lstatSync(file).isFile()) return false;
  const head = Buffer.alloc(8);
  const fd = openSync(file, "r");
  try {
    if (readSync(fd, head, 0, 8, 0) < 8) return false;
  } finally {
    closeSync(fd);
  }
  const magic = head.readUInt32BE(0);
  if (magic === 0xfeedface || magic === 0xfeedfacf || magic === 0xcefaedfe || magic === 0xcffaedfe) return true;
  //? A Java class file starts with 0xcafebabe too: its next word is the class version (45 and up), a fat header's its arch count.
  return (magic === 0xcafebabe || magic === 0xcafebabf) && head.readUInt32BE(4) < 45;
}

export async function launchMacos(ctx: BuildContext, appPath: string, opts: LaunchOptions): Promise<Launched> {
  const exe = join(appPath, "Contents", "MacOS", ctx.project.config.app.fileName);
  return opts.headless ? launchExecutable(exe, opts) : launchThroughLaunchServices(appPath, exe, opts);
}
