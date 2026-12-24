interface WorkflowRun {
  path: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
}

interface TreeMarker {
  expired: boolean;
  workflow_run: { id: number; repository_id: number; head_repository_id: number };
}

/**
 * What GitHub ran of a release commit. The run that publishes leaves out the tests of the libs and apps, the terminal
 * run and the page budget, which the commit's own run of ci.yml has: so that one has to be green first.
 */
export class ReleaseRuns {
  static readonly #api = "https://api.github.com/repos/akan-team/akanjs";
  static readonly #ciFile = ".github/workflows/ci.yml";

  static async #get<Answer>(resource: string): Promise<Answer> {
    const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
    const res = await fetch(`${ReleaseRuns.#api}/${resource}`, {
      headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${resource.replace(/\?.*$/, "")}`);
    return (await res.json()) as Answer;
  }

  /** Why no run vouches for the commit, or null where a green one took it or its very tree. */
  async ciProblemOf({ sha, tree }: { sha: string; tree: string }): Promise<string | null> {
    try {
      const { workflow_runs: runs } = await ReleaseRuns.#get<{ workflow_runs: WorkflowRun[] }>(
        `actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`,
      );
      if (runs.some(({ conclusion }) => conclusion === "success") || (await this.#isTreeTested(tree))) return null;
      const [latest] = runs;
      if (!latest) return "CI ran neither this commit nor another one of the same tree";
      if (latest.status !== "completed")
        return `CI is still running this commit (${latest.html_url}): wait until it is green`;
      return `CI of this commit ended as ${latest.conclusion ?? "unknown"} (${latest.html_url})`;
    } catch (error) {
      return `whether CI passed cannot be read: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  //? The lookup of the `tested` job of ci.yml: a fork can leave a marker under any name, so only a run of this
  //? repository's own branch counts.
  async #isTreeTested(tree: string) {
    const { artifacts } = await ReleaseRuns.#get<{ artifacts: TreeMarker[] }>(
      `actions/artifacts?name=tested-tree-${tree}&per_page=100`,
    );
    for (const { expired, workflow_run: marker } of artifacts) {
      if (expired || marker.head_repository_id !== marker.repository_id) continue;
      const run = await ReleaseRuns.#get<WorkflowRun>(`actions/runs/${marker.id}`);
      if (run.path === ReleaseRuns.#ciFile && run.conclusion === "success") return true;
    }
    return false;
  }

  /** How the last scheduled nightly on main ended, for whoever releases to weigh: it refuses nothing. */
  async lastNightly(): Promise<{ passed: boolean; text: string }> {
    try {
      const { workflow_runs: runs } = await ReleaseRuns.#get<{ workflow_runs: WorkflowRun[] }>(
        "actions/workflows/nightly-e2e.yml/runs?branch=main&event=schedule&status=completed&per_page=1",
      );
      const [run] = runs;
      if (!run) return { passed: false, text: "No nightly run of main has ended yet" };
      return {
        passed: run.conclusion === "success",
        text: `The last nightly run of main (${run.created_at.slice(0, 10)}) ended as ${run.conclusion ?? "unknown"}: ${run.html_url}`,
      };
    } catch (error) {
      return {
        passed: false,
        text: `The last nightly run cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
