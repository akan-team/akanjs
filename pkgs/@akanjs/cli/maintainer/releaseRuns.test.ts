import { afterEach, describe, expect, test } from "bun:test";
import { ReleaseRuns } from "./releaseRuns";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const commit = { sha: "a".repeat(40), tree: "b".repeat(40) };
const ci = ".github/workflows/ci.yml";
const runOf = (conclusion: string | null, overrides: object = {}) => ({
  path: ci,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
  html_url: "https://github.test/runs/1",
  created_at: "2026-12-23T23:24:54Z",
  ...overrides,
});
const markerOf = (id: number, overrides: object = {}) => ({
  expired: false,
  workflow_run: { id, repository_id: 1, head_repository_id: 1 },
  ...overrides,
});

/** Answers by the resource's path; a path that is not named is a 404, as GitHub's is. */
const githubWith = (answers: Record<string, unknown>) => {
  globalThis.fetch = (async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    const resource = pathname.replace("/repos/akan-team/akanjs/", "");
    const name = searchParams.get("head_sha") ?? searchParams.get("name");
    const answer = answers[name ? `${resource} ${name}` : resource];
    return answer === undefined ? new Response("{}", { status: 404 }) : Response.json(answer);
  }) as never;
};
const runsKey = `actions/workflows/ci.yml/runs ${commit.sha}`;
const treeKey = `actions/artifacts tested-tree-${commit.tree}`;

describe("ReleaseRuns", () => {
  test("takes a green run of the commit, a later one as well as the first", async () => {
    githubWith({ [runsKey]: { workflow_runs: [runOf(null), runOf("success")] } });
    expect(await new ReleaseRuns().ciProblemOf(commit)).toBeNull();
  });

  test("takes a green ci.yml run of the same tree from this repository, and no other marker", async () => {
    const none = { [runsKey]: { workflow_runs: [] } };
    githubWith({ ...none, [treeKey]: { artifacts: [markerOf(7)] }, "actions/runs/7": runOf("success") });
    expect(await new ReleaseRuns().ciProblemOf(commit)).toBeNull();

    const marks = {
      "from a fork": [markerOf(7, { workflow_run: { id: 7, repository_id: 1, head_repository_id: 2 } })],
      expired: [markerOf(7, { expired: true })],
    };
    for (const artifacts of Object.values(marks)) {
      githubWith({ ...none, [treeKey]: { artifacts }, "actions/runs/7": runOf("success") });
      expect(await new ReleaseRuns().ciProblemOf(commit)).toContain("CI ran neither this commit");
    }
    for (const run of [runOf("failure"), runOf("success", { path: ".github/workflows/other.yml" })]) {
      githubWith({ ...none, [treeKey]: { artifacts: [markerOf(7)] }, "actions/runs/7": run });
      expect(await new ReleaseRuns().ciProblemOf(commit)).toContain("CI ran neither this commit");
    }
  });

  test("names a run that failed or is not over, and refuses when GitHub does not answer", async () => {
    githubWith({ [runsKey]: { workflow_runs: [runOf(null)] }, [treeKey]: { artifacts: [] } });
    expect(await new ReleaseRuns().ciProblemOf(commit)).toBe(
      "CI is still running this commit (https://github.test/runs/1): wait until it is green",
    );
    githubWith({ [runsKey]: { workflow_runs: [runOf("failure")] }, [treeKey]: { artifacts: [] } });
    expect(await new ReleaseRuns().ciProblemOf(commit)).toBe(
      "CI of this commit ended as failure (https://github.test/runs/1)",
    );
    githubWith({});
    expect(await new ReleaseRuns().ciProblemOf(commit)).toBe(
      "whether CI passed cannot be read: GitHub answered 404 to actions/workflows/ci.yml/runs",
    );
  });

  test("tells how the last nightly run ended", async () => {
    const nightly = "actions/workflows/nightly-e2e.yml/runs";
    githubWith({ [nightly]: { workflow_runs: [runOf("failure")] } });
    expect(await new ReleaseRuns().lastNightly()).toEqual({
      passed: false,
      text: "The last nightly run of main (2026-12-23) ended as failure: https://github.test/runs/1",
    });
    githubWith({ [nightly]: { workflow_runs: [runOf("success")] } });
    expect((await new ReleaseRuns().lastNightly()).passed).toBe(true);
    githubWith({});
    expect((await new ReleaseRuns().lastNightly()).text).toStartWith("The last nightly run cannot be read");
  });
});
