import path from "node:path";
import { ProductionLockfile } from "@akanjs/devkit/akanConfig/productionLockfile";
import type { WorkspaceExecutor } from "@akanjs/devkit/executors";

type SpawnOptions = Parameters<WorkspaceExecutor["spawn"]>[2];

export class WorkspaceInstall {
  readonly #workspace: Pick<WorkspaceExecutor, "spawn" | "workspaceRoot">;
  readonly #args: string[];
  readonly #options: SpawnOptions;

  constructor(
    workspace: Pick<WorkspaceExecutor, "spawn" | "workspaceRoot">,
    args: string[] = [],
    options: SpawnOptions = {},
  ) {
    this.#workspace = workspace;
    this.#args = args;
    this.#options = options;
  }

  async create() {
    await this.#bunInstall("--lockfile-only");
    const lock = await this.#readLock();
    const lean = lock && ProductionLockfile.withoutWebpackPeer(lock);
    if (lean !== lock) await Bun.write(this.#lockPath, lean);
    await this.#bunInstall();
  }

  //? Bun keeps the peers a lockfile names until the renderer's version changes, and then reads webpack in again.
  async update() {
    const lock = await this.#readLock();
    if (ProductionLockfile.leavesWebpackOut(lock)) await this.create();
    else await this.#bunInstall();
  }

  get #lockPath() {
    return path.join(this.#workspace.workspaceRoot, ProductionLockfile.fileName);
  }

  async #readLock() {
    const lock = Bun.file(this.#lockPath);
    return (await lock.exists()) ? await lock.text() : "";
  }

  async #bunInstall(...flags: string[]) {
    await this.#workspace.spawn("bun", ["install", ...flags, ...this.#args], this.#options);
  }
}
