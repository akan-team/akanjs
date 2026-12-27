// akan-native build windows --package msix: a package for the Microsoft Store, or for the device management of a
// company's PCs.
//
//   <fileName>-<version>-<arch>.msix = the app folder (platforms/windows.ts) with
//     AppxManifest.xml   the app's identity, and what the setup program writes to the registry: links, start at login,
//                        notifications
//     Assets/            its logos, which resources.pri lists by size
//
// - Windows installs it to a folder nobody writes, so the updates plugin cannot replace it: `app.packagedAs` in the
//   package's boot.json tells it to ask nobody (plugins/updates/src/desktopPackaged.ts).
// - An installed app keeps what it writes to AppData and to HKEY_CURRENT_USER in a place of its own, which goes with it.
// - The WebView2 Runtime is not in it: a package may not run Microsoft's setup, and Windows 11 has the runtime.

import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { FileType } from "../../../core/src/fileTypes.ts";
import { STARTUP_TASK, toastActivator } from "../../../desktop/src/msix.ts";
import { documentTypes } from "../lib/documents.ts";
import { execOrThrow } from "../lib/exec.ts";
import { iconArt } from "../lib/icons.ts";
import { blank, drawOver, resize } from "../lib/image.ts";
import { CliError, log, ToolchainError } from "../lib/log.ts";
import { type MsixIdentity, msixProblems, msixVersion } from "../lib/msix.ts";
import { encodePng, type Image } from "../lib/png.ts";
import { type BuildContext, SigningError } from "../lib/prepare.ts";
import { findSdkTool, signWindowsFiles } from "../lib/windowssigning.ts";
import { escapeXml } from "../lib/xml.ts";
import { markPackaged, resourcesOf, targetArch } from "./desktop.ts";

export interface MsixManifest extends MsixIdentity {
  /** The app's name, in the Start menu and in Settings. */
  name: string;
  /** Who gives the app out; for the Store the name Partner Center shows. */
  publisherName: string;
  /** Four numbers (lib/msix.ts msixVersion). */
  version: string;
  arch: "x64" | "arm64";
  /** The app's program, in the package's root. */
  exe: string;
  locales: readonly string[];
  schemes: readonly string[];
  fileTypes: readonly Pick<FileType, "name" | "extensions">[];
  /** The name of the StartupTask of an app that can start at login. */
  startupTask?: string;
  /** The COM class a click on a notification calls, in an app that shows some. */
  toastActivator?: string;
  /** Whether the app talks to Bluetooth devices, which the Store tells whoever installs it. */
  bluetooth?: boolean;
}

const extensions = (app: MsixManifest): string => {
  const [name, exe] = [escapeXml(app.name), escapeXml(app.exe)];
  return [
    ...app.schemes.map(
      (scheme) => `        <uap3:Extension Category="windows.protocol">
          <uap3:Protocol Name="${escapeXml(scheme)}" Parameters="&quot;%1&quot;"/>
        </uap3:Extension>
`,
    ),
    //? The name is the package's own for the group, in lower case and without a space.
    ...app.fileTypes.map(
      ({ name, extensions: endings }, i) => `        <uap:Extension Category="windows.fileTypeAssociation">
          <uap3:FileTypeAssociation Name="type${i}" MultiSelectModel="Document" Parameters="&quot;%1&quot;">
            <uap:DisplayName>${escapeXml(name)}</uap:DisplayName>
            <uap:SupportedFileTypes>
${endings.map((ending) => `              <uap:FileType>.${ending}</uap:FileType>`).join("\n")}
            </uap:SupportedFileTypes>
          </uap3:FileTypeAssociation>
        </uap:Extension>
`,
    ),
    ...(app.startupTask
      ? [
          `        <desktop:Extension Category="windows.startupTask" Executable="${exe}" EntryPoint="Windows.FullTrustApplication">
          <desktop:StartupTask TaskId="${app.startupTask}" Enabled="false" DisplayName="${name}"/>
        </desktop:Extension>
`,
        ]
      : []),
    ...(app.toastActivator
      ? [
          `        <com:Extension Category="windows.comServer">
          <com:ComServer>
            <com:ExeServer Executable="${exe}" Arguments="-ToastActivated" DisplayName="${name}">
              <com:Class Id="${app.toastActivator}" DisplayName="${name}"/>
            </com:ExeServer>
          </com:ComServer>
        </com:Extension>
        <desktop:Extension Category="windows.toastNotificationActivation">
          <desktop:ToastNotificationActivation ToastActivatorCLSID="${app.toastActivator}"/>
        </desktop:Extension>
`,
        ]
      : []),
  ].join("");
};

export const msixManifest = (app: MsixManifest): string => {
  const [name, declared] = [escapeXml(app.name), extensions(app)];
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
    xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
    xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
    xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
    xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
    xmlns:com="http://schemas.microsoft.com/appx/manifest/com/windows10"
    xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
    IgnorableNamespaces="uap uap3 desktop com rescap">
  <Identity Name="${app.identity}" Publisher="${escapeXml(app.publisher)}" Version="${app.version}" ProcessorArchitecture="${app.arch}"/>
  <Properties>
    <DisplayName>${name}</DisplayName>
    <PublisherDisplayName>${escapeXml(app.publisherName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Resources>
${app.locales.map((locale) => `    <Resource Language="${escapeXml(locale)}"/>`).join("\n")}
  </Resources>
  <Applications>
    <Application Id="App" Executable="${escapeXml(app.exe)}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${name}" Description="${name}" BackgroundColor="transparent" Square150x150Logo="Assets\\Square150x150Logo.png" Square44x44Logo="Assets\\Square44x44Logo.png"/>
${declared ? `      <Extensions>\n${declared}      </Extensions>\n` : ""}    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust"/>
${app.bluetooth ? '    <DeviceCapability Name="bluetooth"/>\n' : ""}  </Capabilities>
</Package>
`;
};

const LIST_SIZES = [16, 24, 32, 48, 256];

/** The logos by file name. An unplated one keeps the taskbar from drawing the icon on a square of the accent colour. */
export function msixLogos(icon: Image): Map<string, Uint8Array> {
  const plain = (size: number) => encodePng(resize(icon, size, size));
  const tile = (size: number) => {
    const inner = Math.round((size * 2) / 3);
    const margin = Math.round((size - inner) / 2);
    return encodePng(drawOver(blank(size, size), resize(icon, inner, inner), margin, margin));
  };
  const listed = LIST_SIZES.flatMap((size): [string, Uint8Array][] => {
    const png = plain(size);
    return ["", "_altform-unplated", "_altform-lightunplated"].map((form) => [
      `Square44x44Logo.targetsize-${size}${form}.png`,
      png,
    ]);
  });
  return new Map([
    ["StoreLogo.png", plain(50)],
    ["StoreLogo.scale-200.png", plain(100)],
    ["Square44x44Logo.png", plain(44)],
    ["Square44x44Logo.scale-200.png", plain(88)],
    ["Square150x150Logo.png", tile(150)],
    ["Square150x150Logo.scale-200.png", tile(300)],
    ...listed,
  ]);
}

/** MakePri's config without the parts that split the index into one file per scale and language, for a bundle's packages. */
export const wholeIndex = (priConfig: string): string => priConfig.replace(/<packaging>[\s\S]*?<\/packaging>/, "");

async function sdkTool(name: "makepri" | "makeappx", args: string[]): Promise<void> {
  const tool = findSdkTool(name);
  if (!tool)
    throw new ToolchainError(
      `${name} makes an .msix: install the Windows SDK (winget install Microsoft.WindowsSDK.10.0.26100)`,
    );
  const { stdout } = await execOrThrow([tool, ...args], { echo: false });
  for (const line of stdout.split(/\r?\n/)) if (line.trim()) log.tool(name, line);
}

export const notificationClass = ({ config, plugins }: Pick<BuildContext["project"], "config" | "plugins">) =>
  plugins.some(({ manifest }) => manifest.id === "local-notifications" || manifest.id === "push")
    ? toastActivator(config.app.id)
    : undefined;

/** Writes the package beside the app folder `dir`, whose programs are signed already, and answers its path. */
export async function buildMsix(ctx: BuildContext, dir: string): Promise<string> {
  const { config, plugins } = ctx.project;
  const { app, desktop, updates } = config;
  const [art, msix] = [iconArt(config), desktop.msix];
  if (!art || !msix) throw new CliError(msixProblems(config).join("\n"));
  const arch = targetArch(ctx);
  const version = msixVersion(app.version);
  const file = join(ctx.outDir, `${app.fileName}-${app.version}-${arch}.msix`);
  log.step(`package: ${basename(file)}`);
  if (updates)
    log.info(
      "the updates plugin asks no server in an .msix: give out the next version as an .msix, through the same store or device management",
    );
  if (version.startsWith("0."))
    log.warn(`version ${version}: the Microsoft Store takes no package whose first number is 0`);

  const gen = join(ctx.outDir, "gen", "msix");
  rmSync(gen, { recursive: true, force: true });
  const [layout, indexed] = [join(gen, "app"), join(gen, "indexed")];
  mkdirSync(join(indexed, "Assets"), { recursive: true });
  cpSync(dir, layout, { recursive: true });
  markPackaged(join(resourcesOf("windows", layout), "boot.json"), "msix");
  for (const [name, png] of msixLogos(art.master)) writeFileSync(join(indexed, "Assets", name), png);
  cpSync(join(indexed, "Assets"), join(layout, "Assets"), { recursive: true });
  const activator = notificationClass(ctx.project);
  writeFileSync(
    join(layout, "AppxManifest.xml"),
    msixManifest({
      ...msix,
      name: app.name,
      publisherName: desktop.publisher ?? app.name,
      version,
      arch,
      exe: `${app.fileName}.exe`,
      locales: app.locales,
      schemes: config.deepLinks.schemes,
      fileTypes: documentTypes(config.incoming?.documents),
      ...(plugins.some(({ manifest }) => manifest.id === "autostart") ? { startupTask: STARTUP_TASK } : {}),
      ...(activator ? { toastActivator: activator } : {}),
      bluetooth: plugins.some(({ manifest }) => manifest.id === "bluetooth"),
    }),
  );

  const priConfig = join(gen, "priconfig.xml");
  await sdkTool("makepri", ["createconfig", "/cf", priConfig, "/dq", app.locales[0] ?? "en", "/pv", "10.0.0", "/o"]);
  writeFileSync(priConfig, wholeIndex(readFileSync(priConfig, "utf8")));
  const index = join(layout, "resources.pri");
  await sdkTool("makepri", ["new", "/pr", indexed, "/cf", priConfig, "/in", msix.identity, "/of", index, "/o"]);
  await sdkTool("makeappx", ["pack", "/d", layout, "/p", file, "/o"]);
  await sign(ctx, file, msix.publisher);
  rmSync(gen, { recursive: true, force: true });
  log.info(`package ${file} (${Math.round(statSync(file).size / 1024 / 1024)} MB)`);
  return file;
}

async function sign(ctx: BuildContext, file: string, publisher: string): Promise<void> {
  const signing = ctx.windows?.signing;
  if (!signing) {
    log.info(
      "the .msix is not signed: the Microsoft Store signs it, and outside the Store Windows installs a signed one only (--sign)",
    );
    return;
  }
  try {
    await signWindowsFiles(signing, [file], ctx.project.config.app.name);
  } catch (error) {
    if (!(error instanceof SigningError)) throw error;
    throw new SigningError(
      `${error.message}\nWindows signs an .msix only when desktop.msix.publisher is the certificate's subject, letter for letter (now "${publisher}")`,
    );
  }
}
