import { describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { tempRoots } from "@akanjs/devkit/test/testHelpers";

interface WorkflowStep {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
  "timeout-minutes"?: number;
}
interface WorkflowJob {
  needs?: string | string[];
  if?: string;
  uses?: string;
  environment?: string;
  permissions?: Record<string, string>;
  steps?: WorkflowStep[];
  "timeout-minutes"?: number;
}
interface Workflow {
  on: {
    push?: { branches?: string[]; paths?: string[] };
    pull_request?: { paths?: string[] } | null;
    workflow_dispatch?: { inputs?: Record<string, { type?: string; default?: unknown }> };
  };
  concurrency?: { group?: string; "cancel-in-progress"?: boolean };
  permissions?: Record<string, string>;
  jobs: Record<string, WorkflowJob>;
}

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const workflowsDir = path.join(repoRoot, ".github/workflows");
const readYaml = async <Shape>(file: string) => Bun.YAML.parse(await Bun.file(file).text()) as Shape;
const publishWorkflow = await readYaml<Workflow>(path.join(workflowsDir, "npm-publish.yml"));
const jobs = publishWorkflow.jobs;
const ciWorkflow = await readYaml<Workflow>(path.join(workflowsDir, "ci.yml"));
const nightlyJobs = (await readYaml<Workflow>(path.join(workflowsDir, "nightly-e2e.yml"))).jobs;
const canaryJobs = (await readYaml<Workflow>(path.join(workflowsDir, "bun-canary.yml"))).jobs;
const expression = (body: string) => `$\{{ ${body} }}`;
const needsOf = (job: string) => [jobs[job]?.needs ?? []].flat();
const stepRun = (job: string, pick: (step: WorkflowStep) => boolean) => {
  const run = jobs[job]?.steps?.find(pick)?.run;
  if (!run) throw new Error(`no such run step in ${job}`);
  return run;
};
//? GitHub runs a `shell: bash` step as `bash --noprofile --norc -eo pipefail {0}`.
const runStep = async (script: string, cwd: string, env: Record<string, string>) => {
  const file = path.join(cwd, "step.sh");
  await writeFile(file, script);
  const proc = Bun.spawn(["bash", "--noprofile", "--norc", "-eo", "pipefail", file], {
    cwd,
    env: { PATH: process.env.PATH ?? "", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { stdout, exitCode };
};
const hasShellTools = process.platform !== "win32" && ["bash", "jq", "tar"].every((tool) => Bun.which(tool));
const track = tempRoots();
const tempDir = async () => track({ root: await mkdtemp(path.join(os.tmpdir(), "akan-release-workflow-")) }).root;

describe("every workflow", () => {
  test("every action is pinned to a commit, in every workflow and composite action", async () => {
    const files = [
      ...(await Array.fromAsync(new Bun.Glob("*.{yml,yaml}").scan({ cwd: workflowsDir, absolute: true }))),
      ...(await Array.fromAsync(
        new Bun.Glob("*/action.{yml,yaml}").scan({ cwd: path.join(repoRoot, ".github/actions"), absolute: true }),
      )),
    ];
    expect(files.length).toBeGreaterThan(3);
    const unpinned: string[] = [];
    for (const file of files)
      for (const [, used] of (await Bun.file(file).text()).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm))
        if (!used?.startsWith("./") && !/@[0-9a-f]{40}$/.test(used ?? ""))
          unpinned.push(`${path.basename(file)}: ${used}`);
    expect(unpinned).toEqual([]);
  });

  test("a workflow that waits for a change of some paths names ones that are there", async () => {
    const watched: string[] = [];
    const missing: string[] = [];
    for await (const file of new Bun.Glob("*.{yml,yaml}").scan({ cwd: workflowsDir, absolute: true })) {
      const { on } = await readYaml<Workflow>(file);
      for (const pattern of [...(on.push?.paths ?? []), ...(on.pull_request?.paths ?? [])]) {
        watched.push(pattern);
        const found = await stat(path.join(repoRoot, pattern.replace(/\/\*\*$/, ""))).catch(() => null);
        if (!found) missing.push(`${path.basename(file)}: ${pattern}`);
      }
    }
    expect(watched).toContain("pkgs/akanjs/service/predefinedAdaptor/sql/**");
    expect(missing).toEqual([]);
  });
});

describe("npm-publish workflow", () => {
  test("only the job that publishes can mint a token, and only the tag and the release can write", () => {
    expect(publishWorkflow.permissions).toEqual({ contents: "read" });
    const granted = Object.fromEntries(
      Object.entries(jobs).flatMap(([name, job]) => (job.permissions ? [[name, job.permissions]] : [])),
    );
    expect(granted).toEqual({
      plan: { contents: "read", actions: "read" },
      ci: { contents: "read", actions: "read" },
      publish: { "id-token": "write" },
      tag: { contents: "write" },
      release: { contents: "write" },
      extension: { actions: "write" },
    });
    expect(Object.entries(jobs).flatMap(([name, job]) => (job.environment ? [[name, job.environment]] : []))).toEqual([
      ["publish", "npm-publish"],
    ]);
  });

  test("the job that can mint a token checks out and installs nothing", () => {
    const steps = jobs.publish?.steps ?? [];
    expect(steps.map((step) => step.uses?.split("@")[0] ?? "run")).toEqual([
      "actions/download-artifact",
      "actions/setup-node",
      "run",
    ]);
    expect(steps.at(-1)?.run).not.toMatch(/\b(?:bun|npx|npm (?:install|ci|exec))\b/);
  });

  test("no token reaches a log: no step echoes a secret, and the only token named is the job's own", async () => {
    const source = await Bun.file(path.join(workflowsDir, "npm-publish.yml")).text();
    expect(source).not.toContain("secrets.");
    expect(
      [...source.matchAll(/\$\{\{\s*([^}]*token[^}]*)\}\}/gi)].map(([, expression]) => expression?.trim()),
    ).toEqual(["github.token", "github.token", "github.token", "github.token"]);
    expect(source).not.toMatch(/echo[^\n]*(?:GH_TOKEN|NODE_AUTH_TOKEN|NPM_TOKEN)/);
  });

  test("every job waits on the plan, and nothing is tagged or released before the registry serves the packages", () => {
    expect(needsOf("ci")).toEqual(["plan"]);
    expect(needsOf("pack")).toEqual(["plan", "ci"]);
    expect(needsOf("publish")).toEqual(["plan", "pack"]);
    expect(needsOf("served")).toEqual(["plan", "publish"]);
    expect(needsOf("tag")).toContain("served");
    expect(needsOf("release")).toContain("tag");
    expect(needsOf("extension")).toContain("tag");
    expect(jobs.plan?.if).toBeUndefined();
    expect(jobs.ci?.if).toBeUndefined();
  });

  test("a dry run stops after the publish job, and only a stable release makes a GitHub release", () => {
    expect(publishWorkflow.on.workflow_dispatch?.inputs?.dry_run).toMatchObject({ type: "boolean", default: true });
    expect(jobs.served?.if).toBe("needs.plan.outputs.dry_run != 'true'");
    expect(jobs.tag?.if).toBeUndefined();
    expect(jobs.release?.if).toBe("needs.plan.outputs.channel == 'stable'");
    expect(jobs.extension?.if).toBe("needs.plan.outputs.channel == 'stable' && github.ref == 'refs/heads/main'");
    const publish = jobs.publish?.steps?.at(-1);
    expect(publish?.env).toEqual({ DRY_RUN: expression("needs.plan.outputs.dry_run == 'true' && '--dry-run' || ''") });
    expect(publish?.run?.match(/npm publish [^\n]*/g)).toEqual([
      'npm publish "$tarball" --tag "$tag" --provenance $DRY_RUN && continue',
      'npm publish "$tarball" --tag "$tag" --provenance $DRY_RUN',
    ]);
  });

  test("rc and stable runs share one queue and never cancel a publish under way", () => {
    expect(publishWorkflow.concurrency).toEqual({ group: "npm-publish", "cancel-in-progress": false });
  });

  test("a stable release is checked before CI, packed without --prerelease, and an rc as before", () => {
    const planSteps = jobs.plan?.steps ?? [];
    expect(planSteps.at(-1)).toMatchObject({
      if: "steps.channel.outputs.channel == 'stable'",
      run: "bun run akan check-release",
      env: { GH_TOKEN: expression("github.token") },
    });
    expect(planSteps.slice(1).every((step) => step.if === "steps.channel.outputs.channel == 'stable'")).toBe(true);
    const pack = jobs.pack?.steps?.find((step) => step.id === "pack");
    expect(pack?.if).toBe("needs.plan.outputs.channel == 'stable' || steps.release.outputs.release");
    expect(pack?.env).toEqual({ PRERELEASE: expression("needs.plan.outputs.channel == 'rc' && 'rc' || ''") });
    expect(pack?.run?.split("\n")[0]).toBe(
      `bun run akan deploy-akan --registry npm --test false $\{PRERELEASE:+--prerelease "$PRERELEASE"} --pack-to "$RUNNER_TEMP/npm-packs"`,
    );
    expect(jobs.pack?.steps?.find((step) => step.id === "release")?.if).toBe("needs.plan.outputs.channel == 'rc'");
  });

  test.skipIf(!hasShellTools)(
    "the plan names rc for the rc branch and stable for a dispatch on main or an earlier line, and fails any other run",
    async () => {
      const script = stepRun("plan", (step) => step.id === "channel");
      const plan = async (ref: string, event: string, dryRun = "") => {
        const dir = await tempDir();
        const output = path.join(dir, "output");
        await writeFile(output, "");
        const { exitCode } = await runStep(script, dir, {
          GITHUB_REF: ref,
          GITHUB_EVENT_NAME: event,
          GITHUB_OUTPUT: output,
          DRY_RUN: dryRun,
        });
        return { exitCode, output: (await readFile(output, "utf8")).trim().split("\n").filter(Boolean) };
      };

      expect(await plan("refs/heads/rc", "push")).toEqual({ exitCode: 0, output: ["channel=rc"] });
      expect(await plan("refs/heads/rc", "workflow_dispatch", "true")).toEqual({ exitCode: 0, output: ["channel=rc"] });
      expect(await plan("refs/heads/main", "workflow_dispatch", "true")).toEqual({
        exitCode: 0,
        output: ["channel=stable", "dry_run=true"],
      });
      expect(await plan("refs/heads/main", "workflow_dispatch", "false")).toEqual({
        exitCode: 0,
        output: ["channel=stable", "dry_run=false"],
      });
      expect(await plan("refs/heads/release/3.x", "workflow_dispatch", "false")).toEqual({
        exitCode: 0,
        output: ["channel=stable", "dry_run=false"],
      });
      for (const [ref, event] of [
        ["refs/heads/main", "push"],
        ["refs/heads/release/3.x", "push"],
        ["refs/heads/release/4.0.0", "workflow_dispatch"],
        ["refs/heads/release/4.0.x", "workflow_dispatch"],
        ["refs/heads/fix/release/3.x", "workflow_dispatch"],
        ["refs/tags/release/3.x", "workflow_dispatch"],
        ["refs/tags/rc", "workflow_dispatch"],
        ["refs/tags/main", "workflow_dispatch"],
      ])
        expect(await plan(ref ?? "", event ?? "", "false")).toEqual({ exitCode: 1, output: [] });
    },
  );

  test("CI runs the merge commit of an earlier line, as a release needs", () => {
    expect(ciWorkflow.on.push?.branches).toEqual(["main", "release/[0-9]+.x"]);
  });

  test.skipIf(!hasShellTools)(
    "only a release npm tags latest is GitHub's latest, and a job done by hand passes when it is run again",
    async () => {
      const sha = "a".repeat(40);
      const github = async (job: string, { tag = "latest", taggedAt = "", released = false, refused = false } = {}) => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "publish.json"), JSON.stringify({ tag }));
        const gh = [
          "#!/bin/bash",
          `case "$1 $2" in`,
          `  "api repos/akan-team/akanjs/git/ref/"*) echo "${taggedAt}"; [ -n "${taggedAt}" ];;`,
          `  "release view") ${released};;`,
          `  *) echo "$*" >> "${dir}/gh.log"; ${!refused};;`,
          "esac",
        ];
        await writeFile(path.join(dir, "gh"), gh.join("\n"));
        await chmod(path.join(dir, "gh"), 0o755);
        const { exitCode, stdout } = await runStep(
          stepRun(job, (step) => !!step.run),
          dir,
          {
            PATH: `${dir}:${process.env.PATH}`,
            GITHUB_REPOSITORY: "akan-team/akanjs",
            GITHUB_SHA: sha,
            VERSION: "3.5.3",
          },
        );
        const asked = await readFile(path.join(dir, "gh.log"), "utf8").catch(() => "");
        return { exitCode, stdout: stdout.trim(), asked: asked.trim() };
      };

      const newTag = `api repos/akan-team/akanjs/git/refs -f ref=refs/tags/v3.5.3 -f sha=${sha}`;
      expect(await github("tag")).toEqual({ exitCode: 0, stdout: "", asked: newTag });
      expect(await github("tag", { taggedAt: sha })).toEqual({ exitCode: 0, stdout: "", asked: "" });
      expect(await github("tag", { taggedAt: "b".repeat(40), refused: true })).toMatchObject({
        exitCode: 1,
        asked: newTag,
      });
      const { exitCode, stdout } = await github("tag", { refused: true });
      expect(exitCode).toBe(1);
      expect(stdout).toContain(`git push <remote> ${sha}:refs/tags/v3.5.3`);

      const newRelease = (latest: boolean) =>
        `release create v3.5.3 --repo akan-team/akanjs --verify-tag --title 3.5.3 --notes-file release-notes.md --latest=${latest}`;
      expect(await github("release")).toMatchObject({ exitCode: 0, asked: newRelease(true) });
      expect(await github("release", { tag: "latest-3" })).toMatchObject({ exitCode: 0, asked: newRelease(false) });
      expect(await github("release", { tag: "latest-3", released: true })).toMatchObject({ exitCode: 0, asked: "" });
      expect(await github("release", { tag: "latest-3", refused: true })).toMatchObject({ exitCode: 1 });
    },
  );

  const packedRelease = async (tag: string, { published = [] as string[], npmFailsOnce = false } = {}) => {
    const dir = await tempDir();
    const bin = path.join(dir, "bin");
    await mkdir(bin);
    const tarballs: string[] = [];
    for (const [name, dependencies] of [
      ["akanjs", {}],
      ["@akanjs/language", {}],
      ["@akanjs/cli", { akanjs: "4.0.0", ink: "7.0.0" }],
    ] as const) {
      const stage = path.join(dir, "stage", name);
      await mkdir(path.join(stage, "package"), { recursive: true });
      await writeFile(
        path.join(stage, "package/package.json"),
        JSON.stringify({ name, version: "4.0.0", dependencies }),
      );
      const tarball = `${name.replace("@", "").replace("/", "-")}-4.0.0.tgz`;
      Bun.spawnSync(["tar", "-czf", path.join(dir, tarball), "-C", stage, "package"]);
      tarballs.push(tarball);
    }
    await writeFile(path.join(dir, "publish.json"), JSON.stringify({ version: "4.0.0", tag, tarballs }));
    await writeFile(path.join(dir, "published"), published.map((name) => `${name}\n`).join(""));
    //? The registry takes a publish at once and serves the package only after the next wait.
    const taken = `tar -xzOf "$2" package/package.json | jq -r '"\\(.name)/\\(.version)"' >> "${dir}/taken"`;
    const refuseOnce = `[ -e "${dir}/failed" ] || { touch "${dir}/failed"; exit 1; }`;
    const fakes = {
      curl: `#!/bin/bash
for arg; do asked=\${arg#https://registry.npmjs.org/}; done
served() { grep -qxF "$1/4.0.0" "${dir}/published" || exit 22; }
case "$asked" in
  */-/*) served "\${asked%%/-/*}" ;;
  */4.0.0) served "\${asked%/4.0.0}"; echo "{\\"dist\\":{\\"tarball\\":\\"https://registry.npmjs.org/\${asked%/4.0.0}/-/it.tgz\\"}}" ;;
  *) served "$asked"; echo '{"versions":{"4.0.0":{}}}' ;;
esac
`,
      npm: `#!/bin/bash\necho "$*" >> "${dir}/npm.log"\n${npmFailsOnce ? refuseOnce : ""}\n${taken}\n`,
      sleep: `#!/bin/bash\necho "sleep $*" >> "${dir}/npm.log"\n[ ! -e "${dir}/taken" ] || cat "${dir}/taken" >> "${dir}/published"\n`,
    };
    for (const [name, source] of Object.entries(fakes)) {
      await writeFile(path.join(bin, name), source);
      await chmod(path.join(bin, name), 0o755);
    }
    const script = stepRun("publish", (step) => !!step.run?.includes("npm publish"));
    const run = async (dryRun: string) => {
      const result = await runStep(script, dir, { PATH: `${bin}:${process.env.PATH}`, DRY_RUN: dryRun });
      const log = await readFile(path.join(dir, "npm.log"), "utf8").catch(() => "");
      return { ...result, npm: log.trim().split("\n").filter(Boolean) };
    };
    return { run };
  };

  test.skipIf(!hasShellTools)(
    "the publish step sends a package with provenance once npm serves those it depends on, and a dry run waits for none",
    async () => {
      expect(await (await packedRelease("latest")).run("")).toMatchObject({
        exitCode: 0,
        npm: [
          "publish akanjs-4.0.0.tgz --tag latest --provenance",
          "publish akanjs-language-4.0.0.tgz --tag latest --provenance",
          "sleep 30",
          "publish akanjs-cli-4.0.0.tgz --tag latest --provenance",
        ],
      });
      expect(await (await packedRelease("latest")).run("--dry-run")).toMatchObject({
        exitCode: 0,
        npm: [
          "publish akanjs-4.0.0.tgz --tag latest --provenance --dry-run",
          "publish akanjs-language-4.0.0.tgz --tag latest --provenance --dry-run",
          "publish akanjs-cli-4.0.0.tgz --tag latest --provenance --dry-run",
        ],
      });
    },
  );

  test.skipIf(!hasShellTools)(
    "a rerun of the publish step goes on from the first package the registry lacks, and retries a refused one once",
    async () => {
      const rerun = await (
        await packedRelease("rc", { published: ["akanjs/4.0.0", "@akanjs/language/4.0.0"] })
      ).run("");
      expect(rerun.stdout).toContain("akanjs@4.0.0 is already published");
      expect(rerun).toMatchObject({ exitCode: 0, npm: ["publish akanjs-cli-4.0.0.tgz --tag rc --provenance"] });

      const refused = await (await packedRelease("rc", { npmFailsOnce: true })).run("");
      expect(refused).toMatchObject({
        exitCode: 0,
        npm: [
          "publish akanjs-4.0.0.tgz --tag rc --provenance",
          "sleep 30",
          "publish akanjs-4.0.0.tgz --tag rc --provenance",
          "publish akanjs-language-4.0.0.tgz --tag rc --provenance",
          "sleep 30",
          "publish akanjs-cli-4.0.0.tgz --tag rc --provenance",
        ],
      });
    },
  );
});

describe("nightly-e2e workflow", () => {
  const naming = nightlyJobs["named-suites"]?.steps?.[0];
  const suites = Object.keys(nightlyJobs).filter((job) => job !== "named-suites" && job !== "report");
  //? It passes or fails nothing, so there is nothing of it to report on.
  const measurement = "speed";
  const named = (suite: string) => `contains(format(' {0} ', inputs.suites), ' ${suite} ')`;

  test("every suite can be named by hand, and all but the measurement run on schedule and are reported on", () => {
    expect(naming?.env?.SUITES?.split(" ")).toEqual(suites);
    expect(nightlyJobs[measurement]?.if).toBe(expression(named(measurement)));
    const nightly = suites.filter((suite) => suite !== measurement);
    expect(nightlyJobs.report?.needs).toEqual(nightly);
    for (const suite of nightly) expect(nightlyJobs[suite]?.if).toBe(expression(`!inputs.suites || ${named(suite)}`));
  });

  test("only a scheduled run on main can open or close the failure issue", () => {
    expect(nightlyJobs.report?.if).toBe(
      expression("always() && github.event_name == 'schedule' && github.ref == 'refs/heads/main'"),
    );
    expect(Object.keys(nightlyJobs).filter((job) => nightlyJobs[job]?.permissions)).toEqual(["report"]);
  });

  test("a step that runs a suite has a limit below its job's, so that a hang fails there with its log", () => {
    const unlimited = Object.entries(nightlyJobs).flatMap(([job, { steps = [], "timeout-minutes": limit = 0 }]) =>
      steps
        .filter(({ run = "" }) => /bun test |bun run test[A-Z]|runAkan test /.test(run))
        .filter((step) => (step["timeout-minutes"] ?? limit) >= limit)
        .map(({ name, run }) => `${job}: ${name ?? run}`),
    );
    expect(unlimited).toEqual([]);
  });

  test.skipIf(!hasShellTools)("a run by hand that names no such suite fails", async () => {
    const run = async (named: string) =>
      await runStep(naming?.run ?? "", await tempDir(), { NAMED: named, SUITES: suites.join(" ") });

    expect(await run("desktop-e2e gates")).toEqual({ exitCode: 0, stdout: "" });
    expect(await run("desktop-e2e gate")).toEqual({
      exitCode: 1,
      stdout: `::error::No suite is named gate. The suites: ${suites.join(" ")}\n`,
    });
  });
});

describe("the failure issue of a scheduled workflow", () => {
  const reports = {
    "nightly-e2e.yml": nightlyJobs.report?.steps?.at(-1),
    "bun-canary.yml": canaryJobs.report?.steps?.at(-1),
  };

  test("each workflow keeps an issue of its own, told of all its jobs", () => {
    const kept = Object.entries(reports).map(([file, report]) => {
      expect(report?.uses).toBe("./.github/actions/failure-issue");
      expect(report?.with).toMatchObject({ workflow: file, results: expression("toJSON(needs)") });
      return report?.with?.title;
    });
    expect(new Set(kept).size).toBe(kept.length);
    expect(canaryJobs.report?.needs).toEqual(Object.keys(canaryJobs).filter((job) => job !== "report"));
    expect(canaryJobs.report?.if).toBe(nightlyJobs.report?.if);
  });

  test.skipIf(!hasShellTools)(
    "opens once, comments after that, closes on green, and tells of a job that never ran as of one that failed",
    async () => {
      const action = await readYaml<{ runs: { steps: WorkflowStep[] } }>(
        path.join(repoRoot, ".github/actions/failure-issue/action.yml"),
      );
      const told = async (results: Record<string, string>, open: { number: number; title: string }[]) => {
        const dir = await tempDir();
        const gh = [
          "#!/bin/bash",
          `if [ "$1" = api ]; then cat "$ISSUES"; else echo "$1 $2 $([ "$2" = create ] || echo "$3")"; echo "\${@: -1}" > "$BODY"; fi`,
        ];
        await writeFile(path.join(dir, "gh"), gh.join("\n"));
        await chmod(path.join(dir, "gh"), 0o755);
        await writeFile(path.join(dir, "issues.json"), JSON.stringify(open));
        const { stdout, exitCode } = await runStep(action.runs.steps[0]?.run ?? "", dir, {
          PATH: `${dir}:${process.env.PATH}`,
          ISSUES: path.join(dir, "issues.json"),
          BODY: path.join(dir, "body.md"),
          RESULTS: JSON.stringify(
            Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result }])),
          ),
          TITLE: "Suites are failing",
          WORKFLOW: "nightly-e2e.yml",
          RUN_URL: "https://github.test/runs/1",
          GITHUB_REPOSITORY: "akan-team/akanjs",
          GITHUB_REF_NAME: "main",
          GITHUB_SHA: "abc",
        });
        expect(exitCode).toBe(0);
        const body = Bun.file(path.join(dir, "body.md"));
        const jobs = (await body.exists())
          ? (await body.text()).split("\n").filter((line) => line.startsWith("- "))
          : [];
        return [stdout.trim(), ...jobs];
      };
      const mine = [
        { number: 3, title: "Another issue" },
        { number: 8, title: "Suites are failing" },
      ];

      const cancelled = "- `images`: cancelled";
      expect(await told({ gates: "failure", images: "success" }, [])).toEqual(["issue create", "- `gates`: failure"]);
      expect(await told({ gates: "failure", images: "cancelled" }, mine)).toEqual([
        "issue comment 8",
        "- `gates`: failure",
        cancelled,
      ]);
      expect(await told({ gates: "success", images: "success" }, mine)).toEqual(["issue close 8"]);
      expect(await told({ gates: "success", images: "success" }, [])).toEqual([""]);
      expect(await told({ gates: "success", images: "cancelled" }, mine)).toEqual(["issue comment 8", cancelled]);
      expect(await told({ gates: "success", images: "cancelled" }, [])).toEqual(["issue create", cancelled]);
    },
  );
});
