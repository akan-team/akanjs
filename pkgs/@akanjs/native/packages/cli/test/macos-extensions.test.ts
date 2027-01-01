import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingConfig } from "../src/config.ts";
import type { MacosSignature } from "../src/lib/macossigning.ts";
import { parsePlist } from "../src/lib/plist.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import { embedMacosExtension, macosShare } from "../src/platforms/macos-extensions.ts";

const GROUPS = "com.apple.security.application-groups";
const incoming = { share: { text: true, files: ["image/*"] } } satisfies IncomingConfig;
const signedBy = (kind: MacosSignature, teamId?: string) => ({
  kind,
  name: "a certificate",
  sign: kind === "adhoc" ? "-" : "A".repeat(40),
  ...(teamId ? { teamId } : {}),
});

describe("the Mac's share sheet entry", () => {
  let root = "";
  let commands: string[][] = [];
  let spawn: { mockRestore: () => void };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "akan-mac-extensions-"));
    commands = [];
    const run = (command: string[]) => {
      commands.push(command);
      const out = command[command.indexOf("-o") + 1] ?? "";
      if (command.includes("swiftc")) {
        writeFileSync(out, "executable");
        mkdirSync(`${out}.dSYM`, { recursive: true });
      }
      const stdout = command.includes("--show-sdk-path") ? "/MacOSX.sdk\n" : "";
      return { stdout: new Response(stdout).body, stderr: new Response("").body, exited: Promise.resolve(0) };
    };
    spawn = spyOn(Bun, "spawn").mockImplementation(run as unknown as typeof Bun.spawn);
  });
  afterEach(() => {
    spawn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  const context = ({ dev = false, plugins = ["incoming"], takes = incoming as IncomingConfig | null } = {}) =>
    ({
      dev,
      arch: "arm64",
      outDir: root,
      symbols: join(root, "symbols"),
      project: {
        config: {
          app: { id: "com.acme", name: "Acme", version: "1.2.0", build: 7, locales: ["en", "ko"] },
          ...(takes ? { incoming: takes } : {}),
        },
        plugins: plugins.map((id) => ({ manifest: { id } })),
      },
    }) as unknown as BuildContext;

  test("is one of an app that shares and that a team signed", async () => {
    const team = signedBy("distribution", "ABCDE12345");
    expect((await macosShare(context(), team))?.appGroup).toBe("ABCDE12345.com.acme");
    expect((await macosShare(context({ dev: true }), team))?.appGroup).toBe("ABCDE12345.com.acme.debug");
    expect(await macosShare(context({ takes: null }), team)).toBeNull();
    expect(await macosShare(context({ takes: { documents: [] } }), team)).toBeNull();
    await expect(macosShare(context({ plugins: [] }), team)).rejects.toThrow('add "incoming" to plugins');
    for (const kind of ["adhoc", "identity"] as const) expect(await macosShare(context(), signedBy(kind))).toBeNull();
    expect(await macosShare(context(), signedBy("development"))).toBeNull(); // no such certificate in the keychain
  });

  test("lies in PlugIns as macOS wants it, sandboxed and in the app's group", async () => {
    const identity = signedBy("distribution", "ABCDE12345");
    const share = await macosShare(context(), identity);
    if (!share) throw new Error("no share sheet entry");
    const contents = join(root, "Acme.app", "Contents");
    const path = await embedMacosExtension(context(), share.extension, { contents, minimumOs: "15.4", identity });
    expect(path).toBe(join(contents, "PlugIns", "Share.appex"));
    expect(readdirSync(path)).toEqual(["Contents"]);
    expect(readdirSync(join(path, "Contents", "MacOS"))).toEqual(["Share"]);
    expect(readdirSync(join(root, "symbols"))).toEqual(["Share.appex.dSYM"]);
    const info = parsePlist(readFileSync(join(path, "Contents", "Info.plist"), "utf8")) as Record<string, unknown>;
    expect(info).toMatchObject({
      CFBundleExecutable: "Share",
      CFBundleIdentifier: "com.acme.share",
      CFBundleDisplayName: "Acme",
      CFBundlePackageType: "XPC!",
      CFBundleShortVersionString: "1.2.0",
      CFBundleVersion: "7",
      CFBundleSupportedPlatforms: ["MacOSX"],
      CFBundleLocalizations: ["en", "ko"],
      LSMinimumSystemVersion: "15.4",
      AkanNativeAppGroup: "ABCDE12345.com.acme",
      AkanNativeShare: { text: true, links: false, files: ["image/*"], maxFiles: 10 },
    });
    expect(Object.keys(info).filter((key) => /^(UI|MinimumOS|DTPlatform)/.test(key))).toEqual([]);
    const swiftc = commands.find((command) => command.includes("swiftc")) ?? [];
    expect(swiftc).toContain("arm64-apple-macos15.4");
    expect(swiftc.filter((arg) => arg.endsWith("AkanShareController.swift"))).toEqual([
      expect.stringContaining(join("native", "macos", "Share")),
    ]);
    const signed = commands.at(-1) ?? [];
    expect(signed[0]).toBe("/usr/bin/codesign");
    expect(signed).toEqual(expect.arrayContaining(["--timestamp", "runtime", path]));
    const rights = signed[signed.indexOf("--entitlements") + 1] ?? "";
    expect(parsePlist(readFileSync(rights, "utf8"))).toEqual({
      "com.apple.security.app-sandbox": true,
      "com.apple.security.files.user-selected.read-only": true,
      [GROUPS]: ["ABCDE12345.com.acme"],
    });
  });
});
