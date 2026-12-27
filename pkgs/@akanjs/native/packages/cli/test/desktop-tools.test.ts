import { describe, expect, test } from "bun:test";
import {
  assertDesktopTools,
  assertScreen,
  type DesktopToolNeeds,
  missingDesktopTools,
  type ToolHost,
} from "../src/lib/desktopTools.ts";

const UBUNTU = 'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\n';

interface Computer extends Partial<Pick<ToolHost, "osRelease" | "env" | "xcode">> {
  bins?: string[];
  modules?: string[];
}
const computer = ({ bins = [], modules = [], osRelease = UBUNTU, env = {}, xcode = () => true }: Computer) =>
  ({ has: (bin) => bins.includes(bin), module: (name) => modules.includes(name), osRelease, env, xcode }) as ToolHost;
const all = ["webkit2gtk-4.1", "gtk+-3.0", "libsoup-3.0"];
const onLinux = (host: Computer, needs?: DesktopToolNeeds) => missingDesktopTools("linux", computer(host), needs);

describe("what compiling the desktop shell misses", () => {
  test("a new Linux computer hears all of it at once, by the names its distribution gives them", () => {
    expect(onLinux({}, { installer: true })).toEqual([
      "Rust, from https://rustup.rs: curl https://sh.rustup.rs -sSf | sh",
      "sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev squashfs-tools",
    ]);
    expect(onLinux({ bins: ["cargo"], osRelease: 'ID="rocky"\nID_LIKE="rhel centos fedora"\n' })).toEqual([
      "sudo dnf install gcc pkgconf-pkg-config webkit2gtk4.1-devel gtk3-devel libsoup3-devel",
    ]);
    expect(onLinux({ bins: ["cargo", "cc", "pkg-config"], osRelease: "ID=arch\n" })).toEqual([
      "sudo pacman -S webkit2gtk-4.1 gtk3 libsoup3",
    ]);
    expect(onLinux({ bins: ["cargo", "cc", "pkg-config"], modules: all.slice(1), osRelease: "ID=void\n" })).toEqual([
      "sudo apt install libwebkit2gtk-4.1-dev (the names on Debian and Ubuntu)",
    ]);
  });

  test("a computer that has it all, or says itself where a library is, is not stopped", () => {
    const ready = { bins: ["cargo", "clang", "pkg-config"], modules: all };
    expect(onLinux(ready)).toEqual([]);
    expect(onLinux(ready, { installer: true })).toEqual(["sudo apt install squashfs-tools"]);
    expect(onLinux({ bins: ["cargo", "cc"], env: { SYSTEM_DEPS_WEBKIT2GTK_4_1_NO_PKG_CONFIG: "1" } })).toEqual([]);
    expect(onLinux({ bins: ["cargo"], modules: all, env: { CC: "zig cc", PKG_CONFIG: "cargo" } })).toEqual([]);
    expect(onLinux({ bins: ["cargo", "cc"] }, { cross: true })).toEqual([]);
  });

  test("a Mac needs Rust and Apple's compiler, Windows Rust: its linker says itself what it misses", () => {
    const bare = computer({ xcode: () => false });
    expect(missingDesktopTools("macos", bare)).toHaveLength(2);
    expect(missingDesktopTools("macos", bare)[1]).toContain("xcode-select --install");
    expect(missingDesktopTools("macos", computer({ bins: ["cargo"] }))).toEqual([]);
    expect(missingDesktopTools("windows", bare)).toHaveLength(1);
  });

  test("the error lists one a line; a start without a screen is refused before anything is built", () => {
    expect(() => assertDesktopTools("linux", {}, computer({}))).toThrow(
      /run this again:\n {2}- Rust.*\n {2}- sudo apt/,
    );
    expect(() => assertScreen("linux", {})).toThrow("xvfb-run");
    expect(() => assertScreen("linux", { WAYLAND_DISPLAY: "wayland-0" })).not.toThrow();
    expect(() => assertScreen("macos", {})).not.toThrow();
  });
});
