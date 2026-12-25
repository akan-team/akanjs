import type { WorkspaceExecutor } from "@akanjs/devkit/executors";

//* What `create-workspace` wrote before a step that can fail, by content. The file goes with the last step, so finding
//* it means a creation stopped halfway: the files still as they were written are Akan's to write again, no other is.
export class WorkspaceDraft {
  static readonly file = ".akan/creating.json";
  readonly #workspace: WorkspaceExecutor;
  readonly #written: ReadonlyMap<string, string>;
  constructor(workspace: WorkspaceExecutor, written: ReadonlyMap<string, string> = new Map()) {
    this.#workspace = workspace;
    this.#written = written;
  }

  static async of(workspace: WorkspaceExecutor) {
    if (!(await workspace.exists(WorkspaceDraft.file))) return new WorkspaceDraft(workspace);
    const written = (await workspace.readJson(WorkspaceDraft.file)) as Record<string, string>;
    return new WorkspaceDraft(workspace, new Map(Object.entries(written)));
  }

  get isOpen() {
    return this.#written.size > 0;
  }

  async holds(file: string) {
    const hash = this.#written.get(file);
    return hash !== undefined && hash === (await this.#hashOf(file));
  }

  async save(files: readonly string[]) {
    const hashes = await Promise.all(files.map(async (file) => [file, await this.#hashOf(file)] as const));
    await this.#workspace.writeFile(WorkspaceDraft.file, Object.fromEntries(hashes), { silent: true });
  }

  async close() {
    await this.#workspace.remove(WorkspaceDraft.file);
  }

  async #hashOf(file: string) {
    return Bun.hash(await this.#workspace.readFile(file)).toString(36);
  }
}
