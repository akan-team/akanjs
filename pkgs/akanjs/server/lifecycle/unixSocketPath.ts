import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanError } from "akanjs/base";

export interface UnixSocketSite {
  platform?: NodeJS.Platform;
  limit?: number | null;
  tempDir?: string;
}

export class UnixSocketPathTooLongError extends AkanError<"unixSocketPathTooLong"> {
  readonly socketPath: string;
  readonly length: number;
  readonly limit: number;

  constructor(socketPath: string, limit: number, platform: NodeJS.Platform) {
    const length = UnixSocketPath.lengthOf(socketPath);
    const system = platform === "win32" ? "Windows" : platform;
    super(
      "unixSocketPathTooLong",
      `The unix socket path ${socketPath} is ${length} bytes long, and ${system} allows at most ${limit}, so nothing could listen on it. Move the runtime folder (AKAN_RUNTIME_DIR) or the temp folder its sockets fall back to (TEMP on Windows) to a shorter path.`,
    );
    this.name = "UnixSocketPathTooLongError";
    this.socketPath = socketPath;
    this.length = length;
    this.limit = limit;
  }
}

export class UnixSocketPath {
  //? Windows holds sun_path to 108 bytes with its NUL; Bun binds past sun_path on macOS and Linux (measured to 1000).
  static readonly windowsLimit = 107;

  static limitOf(platform: NodeJS.Platform = process.platform): number | null {
    return platform === "win32" ? UnixSocketPath.windowsLimit : null;
  }

  static lengthOf(socketPath: string) {
    return Buffer.byteLength(socketPath, "utf8");
  }

  //* Security: a socket file, not a loopback port, so the user's own folder still decides who connects.
  static fallbackDirOf(runtimeDir: string, site: UnixSocketSite = {}) {
    const platform = site.platform ?? process.platform;
    //? Windows paths ignore case, and a client looking for the socket may spell the drive letter otherwise.
    const key = platform === "win32" ? runtimeDir.toLowerCase() : runtimeDir;
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 12);
    return UnixSocketPath.#pathOf(platform).join(site.tempDir ?? UnixSocketPath.#tempDirOf(platform), `akan-${hash}`);
  }

  static dirFor(runtimeDir: string, name: string, site: UnixSocketSite = {}) {
    const inRuntime = UnixSocketPath.#pathOf(site.platform ?? process.platform).join(runtimeDir, name);
    return UnixSocketPath.#fits(inRuntime, site) ? runtimeDir : UnixSocketPath.fallbackDirOf(runtimeDir, site);
  }

  static pathFor(runtimeDir: string, name: string, site: UnixSocketSite = {}) {
    const dir = UnixSocketPath.dirFor(runtimeDir, name, site);
    return UnixSocketPath.#pathOf(site.platform ?? process.platform).join(dir, name);
  }

  static assertFits(socketPath: string, site: UnixSocketSite = {}) {
    const limit = UnixSocketPath.#limitIn(site);
    if (limit !== null && UnixSocketPath.lengthOf(socketPath) > limit)
      throw new UnixSocketPathTooLongError(socketPath, limit, site.platform ?? process.platform);
  }

  static async prepare(runtimeDir: string, name: string) {
    const dir = UnixSocketPath.dirFor(runtimeDir, name);
    const socketPath = path.join(dir, name);
    UnixSocketPath.assertFits(socketPath);
    await mkdir(dir, dir === runtimeDir ? { recursive: true } : { recursive: true, mode: 0o700 });
    return socketPath;
  }

  static #limitIn(site: UnixSocketSite) {
    return site.limit === undefined ? UnixSocketPath.limitOf(site.platform ?? process.platform) : site.limit;
  }

  static #fits(socketPath: string, site: UnixSocketSite) {
    const limit = UnixSocketPath.#limitIn(site);
    return limit === null || UnixSocketPath.lengthOf(socketPath) <= limit;
  }

  static #pathOf(platform: NodeJS.Platform) {
    return platform === "win32" ? path.win32 : path.posix;
  }

  static #tempDirOf(platform: NodeJS.Platform) {
    if (platform !== "win32" && process.env.XDG_RUNTIME_DIR) return process.env.XDG_RUNTIME_DIR;
    return tmpdir();
  }
}
