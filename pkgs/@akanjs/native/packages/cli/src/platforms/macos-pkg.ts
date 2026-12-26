// akan-native build macos --package pkg: a package that device management installs on a company's Macs, as a person's
// double click or `installer -pkg` does.
//
//   <fileName>-<version>-<arch>.pkg = a product archive (productbuild(1)) of
//     Distribution      the title, the oldest macOS and the CPU it installs on
//     app.pkg           <Name>.app for /Applications
//
// - The installed app is root's, so the updates plugin cannot replace it: `app.packagedAs` in the package's boot.json
//   tells it to ask nobody (plugins/updates/src/desktopPackaged.ts). boot.json is under the app's signature, so the
//   package holds a copy signed again.
// - The app is not notarized by itself: Apple's ticket for a package covers what is in it.

import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import { log } from "../lib/log.ts";
import {
  assessGatekeeper,
  notarize,
  type ResolvedMacosIdentity,
  staple,
  withInstallerIdentity,
} from "../lib/macossigning.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { SigningError } from "../lib/prepare.ts";
import { escapeXml } from "../lib/xml.ts";
import { markPackaged, resourcesOf, targetArch } from "./desktop.ts";

const COMPONENT = "app.pkg";

export interface PkgDistribution {
  id: string;
  name: string;
  version: string;
  /** The oldest macOS the app runs on. */
  minimumOs: string;
}

/** Without `hostArchitectures` an Apple silicon Mac reads the package as an Intel one and asks for Rosetta. */
export const pkgDistribution = ({ id, name, version, minimumOs }: PkgDistribution): string => {
  const [appId, title] = [escapeXml(id), escapeXml(name)];
  return `<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
    <title>${title}</title>
    <product id="${appId}" version="${escapeXml(version)}"/>
    <options customize="never" require-scripts="false" rootVolumeOnly="true" hostArchitectures="arm64"/>
    <volume-check>
        <allowed-os-versions>
            <os-version min="${minimumOs}"/>
        </allowed-os-versions>
    </volume-check>
    <choices-outline>
        <line choice="${appId}"/>
    </choices-outline>
    <choice id="${appId}" title="${title}">
        <pkg-ref id="${appId}"/>
    </choice>
    <pkg-ref id="${appId}">${COMPONENT}</pkg-ref>
</installer-gui-script>
`;
};

/**
 * PackageInfo without the bundles the installer may relocate: it would look for the app by its bundle id and replace
 * the copy it finds, in a Downloads or a build folder, and leave /Applications without one.
 */
export const staysInPlace = (packageInfo: string): string =>
  packageInfo.replace(/<relocate>[\s\S]*?<\/relocate>/, "<relocate/>");

/**
 * Writes the package beside the app and answers its path. `sign` signs a copy of `appPath` whose inner code is signed
 * already.
 */
export async function buildPkg(
  ctx: BuildContext,
  appPath: string,
  minimumOs: string,
  sign: (app: string) => Promise<void>,
): Promise<string> {
  const { app, updates } = ctx.project.config;
  const pkg = join(ctx.outDir, `${app.fileName}-${app.version}-${targetArch(ctx)}.pkg`);
  log.step(`package: ${basename(pkg)}`);
  if (updates)
    log.info("the updates plugin asks no server in a .pkg: give out the next version as a .pkg, to the same Macs");
  const gen = join(ctx.outDir, "gen", "pkg");
  rmSync(gen, { recursive: true, force: true });
  mkdirSync(join(gen, "parts"), { recursive: true });
  const copy = join(gen, basename(appPath));
  cpSync(appPath, copy, { recursive: true, verbatimSymlinks: true });
  markPackaged(join(resourcesOf("macos", copy), "boot.json"), "pkg");
  //? The files become root's: a person needs the rights only their builder had.
  await execOrThrow(["chmod", "-R", "u+rwX,go+rX,go-w", copy], { echo: false });
  await execOrThrow(["xattr", "-cr", copy], { echo: false });
  await sign(copy);

  const built = join(gen, COMPONENT);
  const opened = join(gen, "opened");
  //? --component and not --root, whose package lists /Applications itself with rights to set, and leaves out every CVS
  //? folder and .DS_Store, which breaks the signature of an app that carries one.
  await execOrThrow(
    [
      "/usr/bin/pkgbuild",
      "--quiet",
      "--component",
      copy,
      "--identifier",
      app.id,
      "--version",
      app.version,
      "--install-location",
      "/Applications",
      "--min-os-version",
      minimumOs,
      "--compression",
      "latest",
      built,
    ],
    { echo: false },
  );
  await execOrThrow(["/usr/sbin/pkgutil", "--expand", built, opened], { echo: false });
  const info = join(opened, "PackageInfo");
  writeFileSync(info, staysInPlace(readFileSync(info, "utf8")));
  await execOrThrow(["/usr/sbin/pkgutil", "--flatten", opened, join(gen, "parts", COMPONENT)], { echo: false });

  const distribution = join(gen, "Distribution");
  writeFileSync(distribution, pkgDistribution({ id: app.id, name: app.name, version: app.version, minimumOs }));
  const product = async (identity?: ResolvedMacosIdentity) => {
    await execOrThrow(
      [
        "/usr/bin/productbuild",
        "--quiet",
        "--distribution",
        distribution,
        "--package-path",
        join(gen, "parts"),
        ...(identity ? ["--sign", identity.sign] : []),
        ...(identity?.keychain ? ["--keychain", identity.keychain] : []),
        pkg,
      ],
      { echo: false },
    );
    if (identity) await release(ctx, pkg, identity);
  };
  if (ctx.macos?.pkgSigning) await withInstallerIdentity(ctx.macos.pkgSigning, product);
  else {
    await product();
    if (!ctx.dev)
      log.warn(
        "the .pkg is not signed, and a Mac's device management takes a signed one only (pass --sign with AKAN_NATIVE_MACOS_INSTALLER_IDENTITY or AKAN_NATIVE_MACOS_INSTALLER_CERTIFICATE set)",
      );
  }
  rmSync(gen, { recursive: true, force: true });
  log.info(`package ${pkg} (${Math.round(statSync(pkg).size / 1024 / 1024)} MB)`);
  return pkg;
}

async function release(ctx: BuildContext, pkg: string, identity: ResolvedMacosIdentity): Promise<void> {
  log.info(`signed: ${identity.name}`);
  const notarization = ctx.macos?.notarize;
  if (!notarization) return;
  if (identity.kind !== "distribution")
    throw new SigningError(
      `notarization takes a .pkg signed with a Developer ID Installer identity, and this one is signed with "${identity.name}"`,
    );
  await notarize(pkg, notarization);
  await staple(pkg);
  await assessGatekeeper(pkg, "install");
}
