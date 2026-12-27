// What compiling the desktop shell takes of this computer. Cargo stops at the first thing it misses and names no package
// for it, so the whole list is looked through before.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { DesktopOs } from "../../../core/src/boot.ts";
import { ToolchainError } from "./log.ts";

/** rustup installs into ~/.cargo/bin, which may not be on PATH in the current shell yet. */
export const cargoPath = () => `${join(homedir(), ".cargo", "bin")}${delimiter}${process.env.PATH ?? ""}`;

/** What the check asks of the computer; a test hands in its own. */
export interface ToolHost {
  has: (bin: string) => boolean;
  /** Whether pkg-config finds this module. */
  module: (name: string) => boolean;
  /** Whether Xcode or its command line tools are set up. */
  xcode: () => boolean;
  /** /etc/os-release, or "" without one. */
  osRelease: string;
  env: Record<string, string | undefined>;
}

export interface DesktopToolNeeds {
  /** Builds for another CPU than this computer's: its libraries are elsewhere, and only cargo knows where. */
  cross?: boolean;
  /** Packs an AppImage too. */
  installer?: boolean;
}

const RUSTUP = "Rust, from https://rustup.rs: curl https://sh.rustup.rs -sSf | sh";

const MODULES = ["webkit2gtk-4.1", "gtk+-3.0", "libsoup-3.0"] as const;
type LinuxNeed = "cc" | "pkg-config" | "mksquashfs" | (typeof MODULES)[number];

interface Distribution {
  install: string;
  packages: Record<LinuxNeed, string>;
}

const DEBIAN: Distribution = {
  install: "sudo apt install",
  packages: {
    cc: "build-essential",
    "pkg-config": "pkg-config",
    "webkit2gtk-4.1": "libwebkit2gtk-4.1-dev",
    "gtk+-3.0": "libgtk-3-dev",
    "libsoup-3.0": "libsoup-3.0-dev",
    mksquashfs: "squashfs-tools",
  },
};

const DISTRIBUTIONS: Record<string, Distribution> = {
  debian: DEBIAN,
  ubuntu: DEBIAN,
  fedora: {
    install: "sudo dnf install",
    packages: {
      cc: "gcc",
      "pkg-config": "pkgconf-pkg-config",
      "webkit2gtk-4.1": "webkit2gtk4.1-devel",
      "gtk+-3.0": "gtk3-devel",
      "libsoup-3.0": "libsoup3-devel",
      mksquashfs: "squashfs-tools",
    },
  },
  arch: {
    install: "sudo pacman -S",
    packages: {
      cc: "base-devel",
      "pkg-config": "pkgconf",
      "webkit2gtk-4.1": "webkit2gtk-4.1",
      "gtk+-3.0": "gtk3",
      "libsoup-3.0": "libsoup3",
      mksquashfs: "squashfs-tools",
    },
  },
};

function linuxPackages(needs: readonly LinuxNeed[], osRelease: string): string {
  const [, ids = ""] = /^ID_LIKE="?([^"\n]*)/m.exec(osRelease) ?? [];
  const [, id = ""] = /^ID="?([^"\n]*)/m.exec(osRelease) ?? [];
  const family = [id, ...ids.split(" ")].find((name) => Object.hasOwn(DISTRIBUTIONS, name));
  const { install, packages } = (family && DISTRIBUTIONS[family]) || DEBIAN;
  const names = needs.map((need) => packages[need]).join(" ");
  return `${install} ${names}${family ? "" : " (the names on Debian and Ubuntu)"}`;
}

function missingOnLinux(host: ToolHost, { cross, installer }: DesktopToolNeeds): LinuxNeed[] {
  const compiler = ["cc", "gcc", "clang"].some(host.has) || !!host.env.CC;
  //? The -sys crates ask pkg-config unless a SYSTEM_DEPS_* variable says where a library is.
  const asks = !cross && !Object.keys(host.env).some((name) => name.startsWith("SYSTEM_DEPS_"));
  const pkgConfig = !asks || host.has(host.env.PKG_CONFIG ?? "pkg-config");
  return [
    ...(compiler ? [] : (["cc"] as const)),
    ...(pkgConfig ? [] : (["pkg-config"] as const)),
    ...(asks ? MODULES.filter((name) => !pkgConfig || !host.module(name)) : []),
    ...(installer && !host.has("mksquashfs") ? (["mksquashfs"] as const) : []),
  ];
}

/** What is missing, each with the command that brings it. */
export function missingDesktopTools(os: DesktopOs, host: ToolHost, needs: DesktopToolNeeds = {}): string[] {
  const rust = host.has("cargo") ? [] : [RUSTUP];
  if (os === "macos") return [...rust, ...(host.xcode() ? [] : ["Apple's compiler: xcode-select --install"])];
  if (os !== "linux") return rust;
  const packages = missingOnLinux(host, needs);
  return [...rust, ...(packages.length ? [linuxPackages(packages, host.osRelease)] : [])];
}

const succeeds = (cmd: string[], env: Record<string, string | undefined> = process.env) => {
  try {
    return Bun.spawnSync({ cmd, env, stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  } catch {
    return false;
  }
};

const thisComputer = (): ToolHost => ({
  has: (bin) => !!Bun.which(bin, { PATH: cargoPath() }),
  module: (name) => succeeds([process.env.PKG_CONFIG ?? "pkg-config", "--exists", name]),
  xcode: () => succeeds(["xcode-select", "-p"]),
  osRelease: existsSync("/etc/os-release") ? readFileSync("/etc/os-release", "utf8") : "",
  env: process.env,
});

/** Throws with all that is missing at once. */
export function assertDesktopTools(os: DesktopOs, needs: DesktopToolNeeds = {}, host = thisComputer()): void {
  const missing = missingDesktopTools(os, host, needs);
  if (!missing.length) return;
  throw new ToolchainError(
    `Building a desktop app takes tools this computer does not have. Install them and run this again:\n${missing.map((line) => `  - ${line}`).join("\n")}`,
  );
}

/** A window needs a screen, which a terminal over SSH and a container have not. */
export function assertScreen(os: DesktopOs, env: Record<string, string | undefined> = process.env): void {
  if (os !== "linux" || env.DISPLAY || env.WAYLAND_DISPLAY) return;
  throw new ToolchainError(
    "This terminal has no screen to open the app's window on: DISPLAY and WAYLAND_DISPLAY are not set. Run this in a desktop session, or behind `xvfb-run` to try the app without seeing it.",
  );
}
