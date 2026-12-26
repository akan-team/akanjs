import type { LibExecutor } from "../executors";
import { type AddedLines, VerifyComments } from "../verify/verifyComments";
import { LibSource } from "../workspace/libSource";

interface ReleasedTree {
  /** The release's commit id, as the library's stamp has it. */
  sha: string;
  /** The workspace with the library as that release wrote it. */
  tree: string;
}

/**
 * What an update brought into a library, kept in the checkout that ran it, so that a line of the release is told from
 * one of the workspace. No ref holds the tree: git drops it some weeks later, and nothing is told apart any more.
 */
export class LibReleasedTree {
  readonly #lib: LibExecutor;
  constructor(lib: LibExecutor) {
    this.#lib = lib;
  }

  get #file() {
    return `.akan/library/${this.#lib.name}.json`;
  }

  async write(released: ReleasedTree) {
    await this.#lib.workspace.writeJson(this.#file, released);
  }

  /** The lines of `files` that the library's release did not write; null where that is not known. */
  async ownLines(files: string[]): Promise<AddedLines | null> {
    const { workspace } = this.#lib;
    if (!files.length || !(await workspace.exists(this.#file))) return null;
    const { sha, tree } = (await workspace.readJson(this.#file)) as Partial<ReleasedTree>;
    const stamp = await new LibSource(this.#lib).read();
    if (!tree || stamp?.sha !== sha) return null;
    return await VerifyComments.linesSince(tree, workspace.workspaceRoot, files);
  }
}
