import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanError } from "../../base/akanError";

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
  static limitOf(platform: NodeJS.Platform = process.platform): number | null {
    return platform === "win32" ? 107 : null;
  }

  static lengthOf(socketPath: string) {
    return Buffer.byteLength(socketPath);
  }

  //* Security: a socket file, not a loopback port, so the user's own folder still decides who connects.
  static fallbackDirOf(runtimeDir: string, { platform = process.platform, tempDir }: UnixSocketSite = {}) {
    //? Windows paths ignore case, and a client looking for the socket may spell the drive letter otherwise.
    const key = platform === "win32" ? runtimeDir.toLowerCase() : runtimeDir;
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 12);
    const temp = tempDir ?? ((platform !== "win32" && process.env.XDG_RUNTIME_DIR) || tmpdir());
    return UnixSocketPath.#join(platform, temp, `akan-${hash}`);
  }

  static dirFor(runtimeDir: string, name: string, site: UnixSocketSite = {}) {
    const fits = UnixSocketPath.#limitPassed(UnixSocketPath.#join(site.platform, runtimeDir, name), site) === null;
    return fits ? runtimeDir : UnixSocketPath.fallbackDirOf(runtimeDir, site);
  }

  static pathFor(runtimeDir: string, name: string, site: UnixSocketSite = {}) {
    return UnixSocketPath.#join(site.platform, UnixSocketPath.dirFor(runtimeDir, name, site), name);
  }

  static assertFits(socketPath: string, site: UnixSocketSite = {}) {
    const limit = UnixSocketPath.#limitPassed(socketPath, site);
    if (limit !== null) throw new UnixSocketPathTooLongError(socketPath, limit, site.platform ?? process.platform);
  }

  static async prepare(runtimeDir: string, name: string) {
    const dir = UnixSocketPath.dirFor(runtimeDir, name);
    const socketPath = path.join(dir, name);
    UnixSocketPath.assertFits(socketPath);
    await mkdir(dir, { recursive: true, ...(dir === runtimeDir ? {} : { mode: 0o700 }) });
    return socketPath;
  }

  /** Whether a process is listening on it, rather than one that died having left the file behind. */
  static async answers(socketPath: string): Promise<boolean> {
    try {
      const socket = await Bun.connect<undefined>({ unix: socketPath, socket: { data: () => undefined } });
      socket.end();
      return true;
    } catch {
      return false;
    }
  }

  static #limitPassed(socketPath: string, { platform, limit = UnixSocketPath.limitOf(platform) }: UnixSocketSite) {
    return limit !== null && UnixSocketPath.lengthOf(socketPath) > limit ? limit : null;
  }

  static #join(platform = process.platform, ...parts: string[]) {
    return (platform === "win32" ? path.win32 : path.posix).join(...parts);
  }
}
