import { describe, expect, test } from "bun:test";
import path from "node:path";
import { stagedBuilds } from "./applicationBuild.fixture";

const stage = stagedBuilds();
const phase = (id: string) => [`start ${id}`, `done ${id}`];

describe("the phases of a build", () => {
  test("run one after another, each told to the reporter, and the result says what each did", async () => {
    const { app, runner, heard } = await stage();
    const result = await runner.build();
    expect(heard).toEqual([
      "start prepare",
      "prepared",
      "done prepare",
      ...["boundary", "backend", "ssr", "csr", "assets", "compress", "budget", "metadata"].flatMap(phase),
    ]);
    expect(result.phases.map(({ id, label, summary }) => [id, label, summary])).toEqual([
      ["prepare", "Preparing output directory", undefined],
      ["boundary", "Checking client imports", expect.stringMatching(/^\d+ client files$/)],
      ["backend", "Compiling backend", "5 entrypoints, 2 outputs"],
      ["ssr", "Building SSR route artifacts", "skipped"],
      ["csr", "Building CSR assets", "the csr folder"],
      ["assets", "Trimming unread static assets", "0 font file(s) dropped, 0B freed; 0 kept"],
      ["compress", "Compressing static assets", "no files"],
      ["budget", "Measuring route JS", "no server pages"],
      ["metadata", "Writing production metadata", undefined],
    ]);
    expect(result).toMatchObject({ outputDir: app.dist.cwdPath, environment: "local" });
    expect(result).not.toHaveProperty("routeJs");
    for (const file of ["package.json", "Dockerfile", ".dockerignore", "akan.env.json", "akan.build.json"])
      expect([file, await Bun.file(path.join(app.dist.cwdPath, file)).exists()]).toEqual([file, true]);
  });

  test("say what the app's config or the command turned off", async () => {
    const { runner } = await stage({
      config: "{ web: false, assets: { pruneFonts: false } }",
      options: { budget: "off" },
    });
    const { phases } = await runner.build();
    const summaries = Object.fromEntries(phases.map(({ id, summary }) => [id, summary]));
    expect(summaries).toMatchObject({
      ssr: "disabled by akan.config.ts web.ssr",
      csr: "disabled by akan.config.ts web.csr",
      assets: "disabled by akan.config.ts assets.pruneFonts",
      budget: "off for this build",
    });
  });
});
