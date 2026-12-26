import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withLogSink } from "../src/lib/log.ts";
import { codesign } from "../src/lib/macossigning.ts";
import { toPlist } from "../src/lib/plist.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import { buildPkg, pkgDistribution, staysInPlace } from "../src/platforms/macos-pkg.ts";

const board = { id: "com.acme.board", name: "Board & Co", version: "1.2.0" };
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("a macOS package", () => {
  test("says its title, the oldest macOS and the CPU it is for", () => {
    const distribution = pkgDistribution({ ...board, minimumOs: "26.0" });
    expect(distribution).toContain("<title>Board &amp; Co</title>");
    expect(distribution).toContain('<product id="com.acme.board" version="1.2.0"/>');
    expect(distribution).toContain('<os-version min="26.0"/>');
    expect(distribution).toContain('hostArchitectures="arm64"');
  });

  test("never installs over a copy of the app that is somewhere else", () => {
    const strict = '<strict-identifier>\n<bundle id="com.acme.board"/>\n</strict-identifier>';
    expect(staysInPlace(`${strict}\n<relocate>\n<bundle id="com.acme.board"/>\n</relocate>\n</pkg-info>`)).toBe(
      `${strict}\n<relocate/>\n</pkg-info>`,
    );
  });

  test.if(process.platform === "darwin")(
    "holds a signed copy of the app for /Applications, as root's and readable by everyone",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "akan-native-pkg-"));
      roots.push(root);
      const app = join(root, "Board & Co.app");
      const server = join(app, "Contents", "Resources", "server", "node_modules", "tool", "CVS");
      mkdirSync(server, { recursive: true });
      mkdirSync(join(app, "Contents", "MacOS"));
      writeFileSync(join(server, "Entries"), "1");
      writeFileSync(join(app, "Contents", "Resources", ".DS_Store"), "1");
      writeFileSync(
        join(app, "Contents", "Info.plist"),
        toPlist({ CFBundleExecutable: "board", CFBundleIdentifier: board.id, CFBundlePackageType: "APPL" }),
      );
      writeFileSync(
        join(app, "Contents", "Resources", "boot.json"),
        JSON.stringify({ app: { id: board.id }, plugins: {} }),
      );
      writeFileSync(join(app, "Contents", "MacOS", "board"), readFileSync("/usr/bin/true"));
      chmodSync(join(app, "Contents", "MacOS", "board"), 0o700);
      const adHoc = { sign: "-", name: "ad-hoc", kind: "adhoc" as const };
      await codesign(adHoc, app, { hardened: false });
      const ctx = {
        outDir: root,
        dev: true,
        project: { config: { app: { ...board, fileName: "board", build: 7 } } },
      } as unknown as BuildContext;

      const file = await withLogSink(undefined, () =>
        buildPkg(ctx, app, "15.0", (copy) => codesign(adHoc, copy, { hardened: false })),
      );

      expect(file).toBe(join(root, `board-1.2.0-${process.arch}.pkg`));
      const read = (...cmd: string[]) => Bun.spawnSync(cmd).stdout.toString();
      const opened = join(root, "opened");
      expect(Bun.spawnSync(["pkgutil", "--expand-full", file, opened]).exitCode).toBe(0);
      const info = readFileSync(join(opened, "app.pkg", "PackageInfo"), "utf8");
      expect(info).toContain('install-location="/Applications"');
      expect(info).toContain("<relocate/>");
      const listed = read("lsbom", join(opened, "app.pkg", "Bom")).split("\n");
      const entry = (path: string) => listed.find((line) => line.startsWith(`${path}\t`));
      //? No rights for /Applications itself: the installer would set them.
      expect(entry(".")).toBe(".\t0\t0/0");
      expect(entry("./Board & Co.app/Contents/MacOS/board")).toStartWith(
        "./Board & Co.app/Contents/MacOS/board\t100755\t0/0",
      );

      const installed = join(opened, "app.pkg", "Payload", "Board & Co.app");
      expect(Bun.spawnSync(["/usr/bin/codesign", "--verify", "--deep", "--strict", installed]).exitCode).toBe(0);
      const bootOf = (dir: string) =>
        JSON.parse(readFileSync(join(dir, "Contents", "Resources", "boot.json"), "utf8")) as unknown;
      expect(bootOf(installed)).toEqual({ app: { id: board.id, packagedAs: "pkg" }, plugins: {} });
      expect(bootOf(app)).toEqual({ app: { id: board.id }, plugins: {} });
    },
  );
});
