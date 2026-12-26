import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AkanNativeConfig } from "../src/config.ts";
import { msixProblems, msixVersion } from "../src/lib/msix.ts";
import { decodePng } from "../src/lib/png.ts";
import { projectFromConfig } from "../src/lib/project.ts";
import { findSdkTool } from "../src/lib/windowssigning.ts";
import { parseXml, type XmlElement } from "../src/lib/xml.ts";
import { msixLogos, type MsixManifest, msixManifest, wholeIndex } from "../src/platforms/windows-msix.ts";

const dir = mkdtempSync(join(tmpdir(), "akan-native-msix-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const board: MsixManifest = {
  identity: "Acme.Board",
  publisher: 'CN="Acme & Sons, Ltd", C=KR',
  name: "Board & Co",
  publisherName: "Acme",
  version: "1.2.0.0",
  arch: "x64",
  exe: "board.exe",
  locales: ["en", "ko"],
  schemes: [],
  fileTypes: [],
};

const elements = (root: XmlElement): XmlElement[] => [root, ...root.children.flatMap(elements)];
const named = (manifest: string, name: string) =>
  elements(parseXml(manifest))
    .filter((element) => element.name === name)
    .map(({ attrs }) => Object.fromEntries(attrs));

describe("an .msix's manifest", () => {
  test("names the app as Partner Center does, for Windows 10 1809 and later", () => {
    const manifest = msixManifest(board);
    expect(named(manifest, "Identity")).toEqual([
      {
        Name: "Acme.Board",
        Publisher: 'CN="Acme & Sons, Ltd", C=KR',
        Version: "1.2.0.0",
        ProcessorArchitecture: "x64",
      },
    ]);
    expect(manifest).toContain("<DisplayName>Board &amp; Co</DisplayName>");
    expect(manifest).toContain("<PublisherDisplayName>Acme</PublisherDisplayName>");
    expect(named(manifest, "TargetDeviceFamily")).toMatchObject([{ MinVersion: "10.0.17763.0" }]);
    expect(named(manifest, "Resource")).toEqual([{ Language: "en" }, { Language: "ko" }]);
    expect(named(manifest, "Application")).toMatchObject([
      { Executable: "board.exe", EntryPoint: "Windows.FullTrustApplication" },
    ]);
  });

  test("declares nothing of a feature the app does not use", () => {
    expect(msixManifest(board)).not.toMatch(/<Extensions|protocol|fileType|startupTask|comServer|toast|bluetooth/i);
  });

  test("declares Bluetooth after the capability of every app, as the schema has them", () => {
    const manifest = msixManifest({ ...board, bluetooth: true });
    expect(manifest.match(/<Capabilities>[\s\S]+<\/Capabilities>/)?.[0].match(/<\S+ Name="[^"]+"/g)).toEqual([
      '<rescap:Capability Name="runFullTrust"',
      '<DeviceCapability Name="bluetooth"',
    ]);
  });

  test("declares the app's links and file types, its start at login, off until it asks, and the class a notification calls", () => {
    const toast = "8D3E0A51-2B6C-8F4A-A1D2-0123456789AB";
    const manifest = msixManifest({
      ...board,
      schemes: ["acmeboard", "acme"],
      fileTypes: [
        { name: "Board & plan", extensions: ["board"] },
        { name: "Photo", extensions: ["jpg", "jpeg"] },
      ],
      startupTask: "Start",
      toastActivator: toast,
    });
    expect(named(manifest, "uap3:Protocol")).toEqual([
      { Name: "acmeboard", Parameters: '"%1"' },
      { Name: "acme", Parameters: '"%1"' },
    ]);
    expect(named(manifest, "uap3:FileTypeAssociation")).toEqual([
      { Name: "type0", MultiSelectModel: "Document", Parameters: '"%1"' },
      { Name: "type1", MultiSelectModel: "Document", Parameters: '"%1"' },
    ]);
    expect(manifest).toContain("<uap:DisplayName>Board &amp; plan</uap:DisplayName>");
    expect(manifest.match(/<uap:FileType>[^<]+/g)).toEqual([
      "<uap:FileType>.board",
      "<uap:FileType>.jpg",
      "<uap:FileType>.jpeg",
    ]);
    expect(named(manifest, "desktop:StartupTask")).toEqual([
      { TaskId: "Start", Enabled: "false", DisplayName: "Board & Co" },
    ]);
    expect(named(manifest, "com:Class")).toMatchObject([{ Id: toast }]);
    expect(named(manifest, "com:ExeServer")).toMatchObject([{ Executable: "board.exe" }]);
    expect(named(manifest, "desktop:ToastNotificationActivation")).toEqual([{ ToastActivatorCLSID: toast }]);
  });
});

describe("what the config says for an .msix", () => {
  const image = join(dir, "icon.png");
  writeFileSync(image, "");
  const project = (desktop: AkanNativeConfig["desktop"], version = "1.2.0") =>
    projectFromConfig(
      { app: { id: "com.acme.board", name: "Board", version }, web: { dir: "dist" }, icon: image, desktop },
      dir,
    ).config;
  const msix = { identity: "Acme.Board", publisher: "CN=Acme" };

  test("is refused where Windows would refuse it", () => {
    expect(project({ msix }).desktop.msix).toEqual(msix);
    expect(() => project({ msix: { identity: "Acme Board", publisher: "Acme" } })).toThrow(
      /desktop\.msix\.identity must be 3 to 50[\s\S]+desktop\.msix\.publisher must be a certificate's subject/,
    );
    expect(() => project({ msix: { ...msix, name: "Board" } as never })).toThrow("msix.name");
  });

  test("is missing before anything is built, not after", () => {
    expect(msixProblems(project({ msix }))).toEqual([]);
    expect(msixProblems(project({}))).toEqual([expect.stringContaining("desktop.msix is not set")]);
    expect(msixProblems({ ...project({ msix }), icon: null })).toEqual([expect.stringContaining("icon")]);
    expect(msixProblems(project({ msix }, "2026.70000.1"))).toEqual([expect.stringContaining("over 65535")]);
  });

  test("the version's fourth number stays the Store's", () => {
    expect(msixVersion("1.4.2")).toBe("1.4.2.0");
    expect(msixVersion("1.4.2-rc.3")).toBe("1.4.2.0");
  });
});

test("each logo has the size its name says", () => {
  const icon = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(255) };
  const logos = msixLogos(icon);
  const sizeOf = (name: string) => decodePng(logos.get(name) ?? new Uint8Array()).width;
  expect(sizeOf("StoreLogo.png")).toBe(50);
  expect(sizeOf("Square150x150Logo.scale-200.png")).toBe(300);
  for (const name of logos.keys()) {
    const size = /targetsize-(\d+)/.exec(name)?.[1];
    if (size) expect(sizeOf(name)).toBe(Number(size));
  }
  expect([...logos.keys()].filter((name) => name.endsWith("targetsize-32_altform-unplated.png"))).toHaveLength(1);
});

test("the logos are indexed in one file, also when MakePri's own config splits them", () => {
  expect(
    wholeIndex('<resources>\r\n<packaging>\r\n<autoResourcePackage qualifier="Scale"/>\r\n</packaging>\r\n<index/>'),
  ).toBe("<resources>\r\n\r\n<index/>");
});

test("a tool of the Windows SDK is the newest installed one's, for this CPU", () => {
  const bin = join(dir, "Windows Kits", "10", "bin");
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  for (const version of ["10.0.9999.0", "10.0.26100.0", "10.0.22621.0"]) {
    mkdirSync(join(bin, version, arch), { recursive: true });
    writeFileSync(join(bin, version, arch, "akan-no-such-tool.exe"), "");
  }
  const env = { "ProgramFiles(x86)": dir };
  expect(findSdkTool("akan-no-such-tool", env)).toBe(join(bin, "10.0.26100.0", arch, "akan-no-such-tool.exe"));
  expect(findSdkTool("akan-another-tool", env)).toBeNull();
});
