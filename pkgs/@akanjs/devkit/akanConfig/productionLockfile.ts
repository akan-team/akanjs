import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BoundedChild } from "../util/boundedChild";
import type { PackageJson } from "../workspace/types";

export class ProductionLockfile {
  static readonly fileName = "bun.lock";
  static readonly #rendererEntry = /^.*"react-server-dom-webpack@.*$/gm;

  //? React's server renderer names webpack as a peer for its bundler plugin alone, which nothing here loads, and Bun
  //? installs a peer: with what webpack needs, 68 packages and 27 MB of every image. An app's own webpack stays.
  static withoutWebpackPeer(lock: string) {
    return lock.replace(ProductionLockfile.#rendererEntry, (entry) =>
      entry.replace(/(?<="peerDependencies": \{)[^}]*(?=\})/, (peers) => {
        const kept = peers.split(",").filter((peer) => !peer.trim().startsWith('"webpack":'));
        return kept.length ? `${kept.join(",").trimEnd()} ` : "";
      }),
    );
  }

  static leavesWebpackOut(lock: string) {
    return (
      lock.search(ProductionLockfile.#rendererEntry) !== -1 && ProductionLockfile.withoutWebpackPeer(lock) === lock
    );
  }

  //? Beside a copy of the workspace lockfile, Bun keeps each version it locked and drops what the package.json no
  //? longer reaches; only a package the workspace never locked is resolved from the registry.
  static async prune(workspaceRoot: string, packageJson: PackageJson): Promise<string> {
    const workspaceLock = Bun.file(path.join(workspaceRoot, ProductionLockfile.fileName));
    if (!(await workspaceLock.exists())) throw new Error(`the workspace root has no ${ProductionLockfile.fileName}`);
    const dir = await mkdtemp(path.join(os.tmpdir(), "akan-production-lock-"));
    try {
      const npmrc = Bun.file(path.join(workspaceRoot, ".npmrc"));
      await Promise.all([
        Bun.write(path.join(dir, "package.json"), JSON.stringify(packageJson, null, 2)),
        Bun.write(
          path.join(dir, ProductionLockfile.fileName),
          ProductionLockfile.withoutWebpackPeer(await workspaceLock.text()),
        ),
        ...((await npmrc.exists()) ? [Bun.write(path.join(dir, ".npmrc"), npmrc)] : []),
      ]);
      const name = "bun install --lockfile-only";
      const { stderr, exitCode, signalCode } = await BoundedChild.run(
        [process.execPath, "install", "--lockfile-only", "--no-progress"],
        { name, cwd: dir },
      );
      if (exitCode !== 0)
        throw new Error(stderr.trim() || `${name} ended with ${signalCode ?? `exit code ${exitCode}`}`);
      return await Bun.file(path.join(dir, ProductionLockfile.fileName)).text();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
