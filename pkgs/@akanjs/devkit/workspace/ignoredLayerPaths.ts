import path from "node:path";
import { GitRevision } from "./gitRevision";
import { ModuleLayout } from "./moduleLayout";
import { barrelFacetDirs } from "./workspaceLayout";

export class IgnoredLayerPaths {
  static async of(workspaceRoot: string, sysRoot: string): Promise<string[]> {
    const sysPath = path.relative(workspaceRoot, sysRoot).split(path.sep).join("/");
    const candidates = (
      await Promise.all(
        barrelFacetDirs.map(async (facet) => {
          const { files, dirs } = await ModuleLayout.entriesOf(path.join(sysRoot, facet));
          return [
            ...files.filter((filename) => filename !== "index.ts").map((filename) => `${sysPath}/${facet}/${filename}`),
            ...dirs.map((dirname) => `${sysPath}/${facet}/${dirname}/`),
          ];
        }),
      )
    ).flat();
    return candidates.length ? await IgnoredLayerPaths.#ignoredAmong(workspaceRoot, candidates) : [];
  }

  //? `git check-ignore` exits 1 when nothing is ignored and 128 outside a git repository: neither is a failure here.
  static async #ignoredAmong(workspaceRoot: string, candidates: string[]): Promise<string[]> {
    try {
      const proc = Bun.spawn(GitRevision.argv(["check-ignore", "-z", "--stdin"]), {
        cwd: workspaceRoot,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
        stdin: new Blob([candidates.join("\0")]),
        stdout: "pipe",
        stderr: "ignore",
      });
      const [text, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return exitCode === 0 ? text.split("\0").filter(Boolean) : [];
    } catch {
      return [];
    }
  }
}
