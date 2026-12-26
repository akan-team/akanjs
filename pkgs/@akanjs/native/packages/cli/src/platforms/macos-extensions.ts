// The Mac app's place in the share sheet, Contents/PlugIns/Share.appex. It leaves what is shared in the App Group,
// which macOS opens to a team's programs alone.

import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import { extensionFlags, type IosExtension, macosExtensionInfoPlist } from "../lib/ios-extension.ts";
import { CliError, log } from "../lib/log.ts";
import { codesign, type ResolvedMacosIdentity, teamOf, writeEntitlements } from "../lib/macossigning.ts";
import { languagePlist } from "../lib/nativeconfig.ts";
import { toPlist } from "../lib/plist.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { shareExtension } from "../lib/share-extension.ts";
import { stripSwift } from "../lib/symbols.ts";
import { targetArch } from "./desktop.ts";

export interface MacosShare {
  appGroup: string;
  extension: IosExtension;
}

/** What incoming.share adds to the app `identity` signs; null when it adds nothing. */
export async function macosShare(ctx: BuildContext, identity: ResolvedMacosIdentity): Promise<MacosShare | null> {
  const { config, plugins } = ctx.project;
  const share = config.incoming?.share;
  if (!share) return null;
  if (!plugins.some(({ manifest }) => manifest.id === "incoming"))
    throw new CliError('incoming.share needs the incoming plugin: add "incoming" to plugins');
  const team = await teamOf(identity);
  if (!team) {
    const left = "the app stays out of the share sheet: macOS lets only one signed by a team receive what is shared";
    if (ctx.dev) log.info(left);
    else log.warn(`${left} (pass --sign with an Apple certificate)`);
    return null;
  }
  //? A group that begins with the team's id needs no registration and no profile. A debug build has the release app's id.
  const appGroup = `${team}.${config.app.id}${ctx.dev ? ".debug" : ""}`;
  return { appGroup, extension: shareExtension(share, appGroup, "macos") };
}

/** Builds the extension into the app and signs it: the app's own signature comes after and seals it. */
export async function embedMacosExtension(
  ctx: BuildContext,
  extension: IosExtension,
  { contents, minimumOs, identity }: { contents: string; minimumOs: string; identity: ResolvedMacosIdentity },
): Promise<string> {
  const { app } = ctx.project.config;
  const gen = join(ctx.outDir, "gen", `${extension.id}-extension`);
  const path = join(contents, "PlugIns", `${extension.name}.appex`);
  const inner = join(path, "Contents");
  for (const dir of [gen, join(inner, "MacOS")]) mkdirSync(dir, { recursive: true });
  log.step(`swiftc: ${extension.id} extension, ${extension.summary}`);
  const sdk = (await execOrThrow(["xcrun", "--sdk", "macosx", "--show-sdk-path"], { echo: false })).stdout.trim();
  const target = `${targetArch(ctx) === "x64" ? "x86_64" : "arm64"}-apple-macos${minimumOs}`;
  const exe = join(gen, extension.module);
  await execOrThrow(
    ["xcrun", "swiftc", ...extensionFlags(extension, { target, sdk, dev: ctx.dev }), ...extension.sources, "-o", exe],
    { echo: false, cwd: gen },
  );
  if (!ctx.dev) await stripSwift(exe);
  cpSync(exe, join(inner, "MacOS", extension.module));
  if (ctx.symbols) cpSync(`${exe}.dSYM`, join(ctx.symbols, `${extension.name}.appex.dSYM`), { recursive: true });
  const info = {
    appId: app.id,
    displayName: app.name,
    version: app.version,
    build: String(app.build),
    languages: languagePlist(app.locales),
    minimumOs,
  };
  writeFileSync(join(inner, "Info.plist"), toPlist(macosExtensionInfoPlist(info, extension)));
  await codesign(identity, path, { hardened: true, entitlements: writeEntitlements(gen, extension.entitlements) });
  return path;
}
