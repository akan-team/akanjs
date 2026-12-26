// akan-native build windows --installer: an NSIS setup program around the app folder (CLI-9 installer).
// windows-installer-script.ts says what the setup program does.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { progId } from "../../../desktop/src/fileTypes.ts";
import { documentTypes } from "../lib/documents.ts";
import { exec } from "../lib/exec.ts";
import { CliError, log, ToolchainError } from "../lib/log.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { akanNativeHome } from "../lib/toolchains.ts";
import { hostArch } from "../lib/updates.ts";
import { signWindowsFiles } from "../lib/windowssigning.ts";
import { FORGET_NOTIFICATIONS_SCRIPT, installerScript, STOP_SCRIPT } from "./windows-installer-script.ts";
import { notificationClass } from "./windows-msix.ts";

/** Microsoft's permanent link to the Evergreen Bootstrapper (MicrosoftEdgeWebview2Setup.exe). */
export const WEBVIEW2_BOOTSTRAPPER_URL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
/** The Evergreen Standalone Installer per CPU (MicrosoftEdgeWebView2RuntimeInstaller<X64|ARM64>.exe). */
export const WEBVIEW2_STANDALONE_URLS = {
  x64: "https://go.microsoft.com/fwlink/?linkid=2124701",
  arm64: "https://go.microsoft.com/fwlink/?linkid=2099616",
} as const;
/** MAX_PATH less its NUL: what a PC without long paths enabled (the Windows default) can open or unpack. */
export const WINDOWS_MAX_PATH = 259;
/** `C:\Users\` + a 20-character user name + `\AppData\Local\Programs\`. */
const INSTALL_ROOT = "C:\\Users\\".length + 20 + "\\AppData\\Local\\Programs\\".length;
/** A release's bundle id is `<app.version>-<publish time in seconds>`, ten digits until the year 2286 (lib/publish.ts). */
const SEQUENCE_DIGITS = 10;
/** NTFS's default cluster: every file takes whole clusters on disk. */
const CLUSTER = 4096;

/** The longest path under `folder`, relative and with Windows separators. Links are not followed. */
export function deepestPath(folder: string): string {
  let deepest = "";
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      if (path.length > deepest.length) deepest = path;
      if (entry.isDirectory()) walk(join(dir, entry.name), `${path}\\`);
    }
  };
  walk(folder, "");
  return deepest;
}

/** The bytes of the files under `folder`, and what they take on disk. Links are not followed. */
export function folderSize(folder: string): { bytes: number; disk: number } {
  let bytes = 0;
  let disk = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const { size } = statSync(path);
        bytes += size;
        disk += Math.ceil(size / CLUSTER) * CLUSTER;
      }
    }
  };
  walk(folder);
  return { bytes, disk };
}

/**
 * How long `relative` gets on a typical PC while an update unpacks, the longest it ever is: root, app, then
 * `.update-<bundle>\` and the app again.
 */
export function installedPathLength(appName: string, version: string, relative: string): number {
  const staging = ".update-".length + version.length + 1 + SEQUENCE_DIGITS + 1;
  return INSTALL_ROOT + appName.length + staging + appName.length + 1 + relative.length;
}

/** makensis: AKAN_NATIVE_MAKENSIS, PATH, then where the NSIS installer puts it. */
export function findMakensis(env: Record<string, string | undefined> = process.env): string | null {
  if (env.AKAN_NATIVE_MAKENSIS) return env.AKAN_NATIVE_MAKENSIS;
  const onPath = Bun.which("makensis");
  if (onPath) return onPath;
  for (const base of [env["ProgramFiles(x86)"], env.ProgramFiles]) {
    const candidate = base ? join(base, "NSIS", "makensis.exe") : null;
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

/** The WebView2 setup the installer embeds, downloaded once into the akan-native cache and checked. */
async function cachedWebview2Setup(mode: "bootstrapper" | "standalone", arch: "x64" | "arm64"): Promise<string> {
  const [name, url, minBytes] =
    mode === "standalone"
      ? [`MicrosoftEdgeWebView2RuntimeInstaller${arch.toUpperCase()}.exe`, WEBVIEW2_STANDALONE_URLS[arch], 50_000_000]
      : ["MicrosoftEdgeWebview2Setup.exe", WEBVIEW2_BOOTSTRAPPER_URL, 100_000];
  const file = join(akanNativeHome(), "cache", "webview2", name);
  if (!existsSync(file)) {
    log.info(
      `downloading the WebView2 ${mode === "standalone" ? `Runtime for ${arch}` : "Evergreen Bootstrapper"} (${url})`,
    );
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok) throw new CliError(`the WebView2 ${mode} download answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length < minBytes || bytes[0] !== 0x4d || bytes[1] !== 0x5a)
      throw new CliError(`the WebView2 ${mode} download is not a Windows program`);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, bytes);
  }
  if (process.platform === "win32") {
    const signer = await exec(
      [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$s = Get-AuthenticodeSignature -LiteralPath $env:AKAN_NATIVE_WEBVIEW2_SETUP; if ($s.Status -eq 'Valid') { $s.SignerCertificate.Subject }",
      ],
      { echo: false, env: { AKAN_NATIVE_WEBVIEW2_SETUP: file } },
    );
    if (!signer.stdout.includes("O=Microsoft Corporation"))
      throw new CliError(`${file} is not signed by Microsoft; delete it to download it again`);
  }
  return file;
}

const SIGNING_ENV = "AKAN_NATIVE_WINDOWS_SIGNING";

/** The command `!uninstfinalize` runs on the uninstaller: this Bun on a script that signs it as the app was signed. */
function uninstallerSigner(gen: string, description: string): string {
  const script = join(gen, "sign-uninstaller.ts");
  writeFileSync(
    script,
    `// Generated by akan-native build. Do not edit.
import { signWindowsFiles } from ${JSON.stringify(join(import.meta.dir, "..", "lib", "windowssigning.ts"))};

await signWindowsFiles(JSON.parse(process.env.${SIGNING_ENV} ?? "{}"), [process.argv[2] ?? ""], ${JSON.stringify(description)});
`,
  );
  return `"${process.execPath}" "${script}" "%1"`;
}

/** A signed setup program is one to give out: what it lacks without a publisher. */
export const publisherWarning = (signed: boolean, publisher: string | undefined): string | null =>
  signed && !publisher
    ? "desktop.publisher is not set: Settings > Apps shows no publisher for the app, and the Microsoft Store refuses a setup program without one"
    : null;

/** Writes the setup program next to the app folder and answers its path. */
export async function buildWindowsInstaller(ctx: BuildContext, folder: string): Promise<string> {
  const makensis = findMakensis();
  if (!makensis)
    throw new ToolchainError(
      "NSIS (makensis) builds the installer: winget install NSIS.NSIS on Windows (or set AKAN_NATIVE_MAKENSIS)",
    );
  const { config } = ctx.project;
  const publisher = publisherWarning(!!ctx.windows?.signing, config.desktop.publisher);
  if (publisher) log.warn(publisher);
  const gen = join(ctx.outDir, "gen");
  mkdirSync(gen, { recursive: true });
  const stopScript = join(gen, "stop-app.ps1");
  writeFileSync(stopScript, STOP_SCRIPT);
  const activator = notificationClass(ctx.project);
  const forgetScript = join(gen, "forget-notifications.ps1");
  if (activator) writeFileSync(forgetScript, FORGET_NOTIFICATIONS_SCRIPT);
  const icon = join(gen, "app.ico");
  const outFile = join(ctx.outDir, `${config.app.fileName}-${config.app.version}-${ctx.arch ?? hostArch()}-setup.exe`);
  const script = join(gen, "installer.nsi");
  const deepest = deepestPath(folder);
  const longest = installedPathLength(config.app.name, config.app.version, deepest);
  if (longest > WINDOWS_MAX_PATH - 20)
    log.warn(
      `${deepest} reaches about ${longest} characters under %LOCALAPPDATA%\\Programs while an update unpacks: Windows refuses paths over ${WINDOWS_MAX_PATH} unless long paths are enabled, so the installer or an update fails on such a PC. Shorten app.name or that path.`,
    );
  const webview2Setup = await cachedWebview2Setup(config.desktop.webview2, ctx.arch ?? hostArch());
  const size = folderSize(folder);
  writeFileSync(
    script,
    `﻿${installerScript({
      name: config.app.name,
      id: config.app.id,
      exe: `${config.app.fileName}.exe`,
      version: config.app.version,
      build: config.app.build,
      folder,
      entries: readdirSync(folder).map((name) => ({ name, dir: statSync(join(folder, name)).isDirectory() })),
      space: { install: size.disk, unpack: size.bytes + statSync(webview2Setup).size },
      schemes: config.deepLinks.schemes,
      fileTypes: documentTypes(config.incoming?.documents).map((type) => ({
        progId: progId(config.app.id, type),
        extensions: type.extensions,
      })),
      ...(activator ? { notifications: { activator, forgetScript } } : {}),
      ...(existsSync(icon) ? { icon } : {}),
      ...(config.desktop.publisher ? { publisher: config.desktop.publisher } : {}),
      webview2Setup,
      stopScript,
      outFile,
      ...(ctx.windows?.signing ? { signUninstaller: uninstallerSigner(gen, `${config.app.name} Uninstall`) } : {}),
    })}`,
  );
  log.step("installer: makensis");
  const signing = ctx.windows?.signing;
  const result = await exec([makensis, "/V2", script], {
    echo: false,
    //? The signer reads its settings here, so a .pfx password reaches no file and no makensis argument.
    ...(signing ? { env: { [SIGNING_ENV]: JSON.stringify(signing) } } : {}),
  });
  if (result.code !== 0 || !existsSync(outFile))
    throw new CliError(`makensis failed:\n${(result.stdout + result.stderr).trim().split("\n").slice(-20).join("\n")}`);
  if (signing) await signWindowsFiles(signing, [outFile], `${config.app.name} Setup`);
  log.info(`installer ${outFile} (${Math.round(readFileSync(outFile).length / 1024 / 1024)} MB)`);
  return outFile;
}
