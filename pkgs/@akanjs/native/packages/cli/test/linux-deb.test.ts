import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageEntry } from "../../desktop/src/deeplinks.ts";
import { withLogSink } from "../src/lib/log.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import { arArchive, buildDeb, debControl, debName } from "../src/platforms/linux-deb.ts";

const board = {
  id: "com.acme.Task_Board",
  name: "Board",
  version: "1.2.0",
  build: 7,
  arch: "x64" as const,
  opens: true,
  brings: false,
  size: 5_000_000,
};
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("a Debian package", () => {
  test("says what it is, who gives it out and what it needs", () => {
    expect(debControl({ ...board, publisher: "Acme Ltd", glibc: "2.35" })).toBe(
      [
        "Package: com.acme.task-board",
        "Version: 1.2.0-7",
        "Architecture: amd64",
        "Maintainer: Acme Ltd",
        "Installed-Size: 4883",
        "Depends: libc6 (>= 2.35), libgtk-3-0, libwebkit2gtk-4.1-0 (>= 2.40), desktop-file-utils",
        "Section: misc",
        "Priority: optional",
        "Description: Board",
        "",
      ].join("\n"),
    );
    const plain = debControl({ ...board, name: "Board\nEssential: yes", opens: false, arch: "arm64" });
    expect(plain).toContain("\nArchitecture: arm64\nMaintainer: Board Essential: yes\n");
    expect(plain).toContain("\nDepends: libc6, libgtk-3-0, libwebkit2gtk-4.1-0 (>= 2.40)\n");
    expect(plain).not.toContain("\nEssential");
    expect(debControl({ ...board, brings: true })).toContain(", desktop-file-utils, shared-mime-info\n");
  });

  test("is named by the app id, in the letters a package name may have", () => {
    expect(debName("com.example.app")).toBe("com.example.app");
    expect(debName("com.Example.my_App")).toBe("com.example.my-app");
  });

  test("is an ar archive whose members start at even offsets", () => {
    const archive = arArchive([
      { name: "debian-binary", data: Buffer.from("2.0\n") },
      { name: "odd", data: Buffer.from("abc") },
      { name: "last", data: Buffer.from("de") },
    ]).toString("latin1");
    const header = (name: string, size: number) =>
      `${name.padEnd(16)}0           0     0     100644  ${String(size).padEnd(10)}\`\n`;
    expect(archive).toBe(`!<arch>\n${header("debian-binary", 4)}2.0\n${header("odd", 3)}abc\n${header("last", 2)}de`);
  });

  //? dpkg-deb reads what we write: only Debian and Ubuntu have it, and the build needs GNU tar, as Linux has.
  test.if(process.platform === "linux" && Bun.which("dpkg-deb") !== null)(
    "installs the app folder, its launcher entry and its icon as root's",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "akan-native-deb-"));
      roots.push(root);
      const folder = join(root, "board");
      const deep = join("resources", "server", "node_modules", "a-package-with-a-long-name".repeat(6), "index.js");
      mkdirSync(join(folder, deep, ".."), { recursive: true });
      writeFileSync(join(folder, "board"), "#!/bin/sh\n");
      chmodSync(join(folder, "board"), 0o700);
      writeFileSync(join(folder, deep), "1");
      writeFileSync(join(folder, "resources", "icon.png"), "png");
      writeFileSync(join(folder, "resources", "boot.json"), JSON.stringify({ app: { id: board.id }, plugins: {} }));
      symlinkSync("boot.json", join(folder, "resources", "current"));
      const ctx = {
        outDir: root,
        arch: "x64",
        project: {
          config: {
            app: { id: board.id, name: "Board", fileName: "board", version: "1.2.0", build: 7 },
            deepLinks: { schemes: ["board"] },
            desktop: {},
          },
        },
      } as unknown as BuildContext;

      const file = await withLogSink(undefined, () => buildDeb(ctx, folder));

      expect(file).toBe(join(root, "board-1.2.0-x64.deb"));
      const read = (...args: string[]) => Bun.spawnSync(["dpkg-deb", ...args]).stdout.toString();
      expect(read("--field", file, "Package", "Version")).toBe("Package: com.acme.task-board\nVersion: 1.2.0-7\n");
      const contents = read("--contents", file).split("\n");
      const entry = (path: string) => contents.find((line) => line.includes(` ./${path}`)) ?? "";
      expect(entry(`opt/${board.id}/board`)).toStartWith("-rwxr-xr-x root/root");
      expect(entry(`opt/${board.id}/${deep}`)).toStartWith("-rw-r--r-- root/root");
      expect(entry(`opt/${board.id}/resources/current`)).toEndWith("-> boot.json");
      expect(entry(`usr/share/icons/hicolor/256x256/apps/${board.id}.png`)).toStartWith("-rw-r--r-- root/root");

      const unpacked = join(root, "unpacked");
      expect(Bun.spawnSync(["dpkg-deb", "--extract", file, unpacked]).exitCode).toBe(0);
      const launcher = readFileSync(join(unpacked, `usr/share/applications/${packageEntry(board.id)}`), "utf8");
      expect(launcher).toContain(`\nExec="/opt/${board.id}/board" %u\n`);
      expect(launcher).toContain("\nMimeType=x-scheme-handler/board;\n");
      expect(launcher).not.toContain("NoDisplay");
      const bootOf = (dir: string) => JSON.parse(readFileSync(join(dir, "resources", "boot.json"), "utf8")) as unknown;
      expect(bootOf(join(unpacked, "opt", board.id))).toEqual({
        app: { id: board.id, packagedAs: "deb" },
        plugins: {},
      });
      expect(bootOf(folder)).toEqual({ app: { id: board.id }, plugins: {} });
    },
  );
});
