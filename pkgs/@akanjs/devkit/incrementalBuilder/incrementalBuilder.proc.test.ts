import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { BuilderMessage, BuilderReq } from "akanjs/server/buildContract";
import { createTempApp, tempRoots, writeText } from "../test/testHelpers";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const track = tempRoots();

const crashWindowMs = 2_000;

const pageRendering = (node: string, imports = "") =>
  `import { page } from "akanjs/client";\n${imports}export default page().render(() => ${node});\n`;

//? Inside the checkout: with no node_modules above it, `Bun.resolveSync` blocks the builder on an npm download.
const tempApp = async () => track(await createTempApp("demo", path.join(import.meta.dir, "..", "local")));

const linesOf = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1) : []);

const neverSent = async (proc: Bun.Subprocess, what: string, waitedMs: number) => {
  const exited = proc.exitCode !== null ? `exited ${proc.exitCode}` : "still running";
  proc.kill();
  await proc.exited;
  const log = proc.stderr instanceof ReadableStream ? (await new Response(proc.stderr).text()).slice(-4_000) : "";
  return new Error(
    `the builder never sent ${what} (${exited} after ${waitedMs} ms)${log ? `; its log ends:\n${log}` : ""}`,
  );
};

const until = async (proc: Bun.Subprocess, what: string, condition: () => boolean, timeoutMs = 40_000) => {
  const start = Date.now();
  while (!condition()) {
    if (proc.exitCode !== null || Date.now() > start + timeoutMs) throw await neverSent(proc, what, Date.now() - start);
    await wait(20);
  }
};

describe("incremental builder process", () => {
  test("says why and where a route's client bundle failed, in its answer, its build status and its log, at the builder's generation", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    // The batch runner looks under the workspace root first: a stand-in for the boot build, which needs a whole app.
    // Each stand-in waits for the runner's release, as the real worker does: one exiting at once can lose all it sent.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation } = JSON.parse(process.argv[2]);
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    const page = path.join(appDir, "page/_index.tsx");
    await writeText(page, 'import { Broken } from "../ui/Broken";\nexport default Broken;\n');
    await writeText(
      path.join(appDir, "ui/Broken.tsx"),
      '"use client";\nimport { gone } from "./not-there";\nexport const Broken = () => gone;\n',
    );

    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
        AKAN_BUILDER_INITIAL_GENERATION: "5",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      proc.send({
        type: "build-route",
        id: 1,
        routeId: "page:/",
        seeds: [page],
        knownEntries: [],
        generation: 3,
      } satisfies BuilderReq);
      await until(proc, "build-route-res", () => messages.some((message) => message.type === "build-route-res"));
    } finally {
      proc.kill();
      //? Windows refuses to remove a directory a live process has as its cwd.
      await proc.exited;
    }
    const log = await new Response(proc.stderr).text();

    const reason = '"./not-there" (apps/demo/ui/Broken.tsx:2:22)';
    expect(messages.find((message) => message.type === "build-route-res")).toMatchObject({
      id: 1,
      ok: false,
      error: expect.stringContaining(reason),
    });
    expect(messages.find((message) => message.type === "build-status")).toMatchObject({
      data: { generation: 6, phase: "route", ok: false, message: expect.stringContaining(reason), scope: "page:/" },
    });
    expect(log).toContain(reason);
  }, 90_000);

  test("says its boot artifact is built, with the build's parts, before it says it is ready", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation } = JSON.parse(process.argv[2]);
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] }, basePhaseMs: { styles: 7, pages: 5, total: 9 } } });
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), "export default () => null;\n");
    const messages: { type: string; phaseMs?: Record<string, number> }[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      ipc: (message: { type: string; phaseMs?: Record<string, number> }) => {
        messages.push(message);
      },
    });
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
    } finally {
      proc.kill();
      await proc.exited;
    }

    const types = messages.map((message) => message.type);
    expect(types.slice(0, 2)).toEqual(["base-built", "builder-ready"]);
    expect(messages[0]).toEqual({ type: "base-built", phaseMs: { styles: 7, pages: 5, total: 9 } });
  }, 90_000);

  test("builds a view's shell once on request, answers with its failure, and reports it to no tab", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    // A stand-in batch: boots, and fails a shell batch by naming the needs it was handed.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation, needs } = JSON.parse(process.argv[2]);
const errors = needs.includes("base") ? {} : { shell: "handed " + needs.join(",") };
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), pageRendering("null"));
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      proc.send({ type: "build-csr", id: 7, reason: "mcp app view", shell: true } satisfies BuilderMessage);
      await until(proc, "build-csr-res", () => messages.some((message) => message.type === "build-csr-res"));
    } finally {
      proc.kill();
      await proc.exited;
    }
    expect(messages.find((message) => message.type === "build-csr-res")).toEqual({
      type: "build-csr-res",
      id: 7,
      ok: false,
      error: "handed shell",
    });
    expect(messages.some((message) => message.type === "build-status")).toBe(false);
  }, 90_000);

  test("draws the app's graph and Change Map on request, with the libs it reaches and no other app", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation } = JSON.parse(process.argv[2]);
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), "export default () => null;\n");
    const moduleFiles = (owner: string, name: string) => {
      const model = `${name[0].toUpperCase()}${name.slice(1)}`;
      return [
        writeText(
          path.join(root, owner, `lib/${name}/${name}.constant.ts`),
          `export class ${model} extends via((field) => ({ name: field(String) })) {}\n`,
        ),
        writeText(
          path.join(root, owner, `lib/${name}/${name}.service.ts`),
          `export class ${model}Service extends serve(db.${name}, () => ({})) {}\n`,
        ),
      ];
    };
    await Promise.all([
      ...moduleFiles("apps/demo", "memo"),
      ...moduleFiles("apps/other", "note"),
      ...moduleFiles("libs/shared", "file"),
    ]);
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(
        ["git", "-c", "user.name=akan", "-c", "user.email=akan@example.com", "-c", "commit.gpgsign=false", ...args],
        { cwd: root, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
      );
      expect(result.exitCode).toBe(0);
    };
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", "base");
    await Promise.all(
      [
        ["apps/demo/lib/memo/memo.constant.ts", "Memo"],
        ["apps/other/lib/note/note.constant.ts", "Note"],
      ].map(([file, model]) =>
        writeText(
          path.join(root, file),
          `export class ${model} extends via((field) => ({ name: field(String), pinned: field(Boolean) })) {}\n`,
        ),
      ),
    );
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      proc.send({ type: "build-graph", id: 5 } satisfies BuilderMessage);
      proc.send({ type: "build-graph", id: 6, changes: { since: null } } satisfies BuilderMessage);
      proc.send({ type: "build-graph", id: 7, changes: { since: "main" } } satisfies BuilderMessage);
      await until(
        proc,
        "build-graph-res",
        () => messages.filter((message) => message.type === "build-graph-res").length === 3,
      );
    } finally {
      proc.kill();
      await proc.exited;
    }
    const answerTo = (id: number) => {
      const answer = messages.find((message) => message.type === "build-graph-res" && message.id === id);
      if (answer?.type !== "build-graph-res" || !answer.ok) throw new Error(`no graph: ${JSON.stringify(answer)}`);
      return answer.data;
    };
    const graph = answerTo(5);
    if (!("graph" in graph)) throw new Error("build-graph answered with changes");
    expect(graph.workspaceRoot).toBe(root);
    expect(graph.graph.nodes.map((node) => node.id).sort()).toEqual([
      "model:apps/demo:memo",
      "model:libs/shared:file",
      "route:apps/demo:/",
    ]);
    const changes = answerTo(6);
    if (!("changes" in changes) || "error" in changes.changes)
      throw new Error(`no changes: ${JSON.stringify(changes)}`);
    expect(changes.changes.nodes.map(({ id, change }) => [id, change])).toEqual([["model:apps/demo:memo", "changed"]]);
    expect(changes.changes.summary).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(answerTo(7)).toEqual(changes);
  }, 90_000);

  test("maps the framework on request, and maps it again after a save under pkgs/akanjs", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation } = JSON.parse(process.argv[2]);
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), "export default () => null;\n");
    await writeText(
      path.join(appDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { target: "ESNext", paths: { "akanjs/*": ["./pkgs/akanjs/*"] } } }),
    );
    await writeText(path.join(root, "pkgs/akanjs/base/scalar.ts"), "export class Scalar {}\n");
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const classesAnsweredTo = async (id: number) => {
      proc.send({ type: "build-graph", id, framework: true } satisfies BuilderMessage);
      await until(proc, `build-graph-res ${id}`, () =>
        messages.some((message) => message.type === "build-graph-res" && message.id === id),
      );
      const answer = messages.find((message) => message.type === "build-graph-res" && message.id === id);
      if (answer?.type !== "build-graph-res" || !answer.ok || !("framework" in answer.data))
        throw new Error(`no framework map: ${JSON.stringify(answer)}`);
      expect(answer.data.workspaceRoot).toBe(root);
      return answer.data.framework?.facets.flatMap(({ classes }) => classes.map(({ name }) => name));
    };
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      expect(await classesAnsweredTo(1)).toEqual(["Scalar"]);
      await writeText(path.join(root, "pkgs/akanjs/base/scalar.ts"), "export class Scalar {}\nexport class Unit {}\n");
      const deadline = Date.now() + 15_000;
      let id = 2;
      while (Date.now() < deadline) {
        if ((await classesAnsweredTo(id++))?.includes("Unit")) break;
        await wait(200);
      }
      expect(await classesAnsweredTo(id)).toEqual(["Scalar", "Unit"]);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 40_000);

  test("answers a second shell request in the same generation without building again", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const ledger = path.join(root, "batches.log");
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation, needs } = JSON.parse(process.argv[2]);
require("node:fs").appendFileSync(${JSON.stringify(ledger)}, needs.join(",") + "\\n");
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), pageRendering("null"));
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const answers = () => messages.filter((message) => message.type === "build-csr-res");
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      proc.send({ type: "build-csr", id: 7, reason: "mcp app view", shell: true } satisfies BuilderMessage);
      await until(proc, "the first build-csr-res", () => answers().length === 1);
      proc.send({ type: "build-csr", id: 8, reason: "mcp app view", shell: true } satisfies BuilderMessage);
      await until(proc, "the second build-csr-res", () => answers().length === 2);
    } finally {
      proc.kill();
      await proc.exited;
    }
    expect(answers()).toEqual([
      { type: "build-csr-res", id: 7, ok: true },
      { type: "build-csr-res", id: 8, ok: true },
    ]);
    const batches = (await Bun.file(ledger).text()).trim().split("\n");
    expect(batches.filter((needs) => needs === "shell")).toHaveLength(1);
  }, 90_000);

  test("builds the shell again once the css it inlined is replaced, though the generation has not moved", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const ledger = path.join(root, "batches.log");
    const gate = path.join(root, "css-lands");
    const landed = { "": { cssUrl: "/_akan/styles/root-next.css", cssRelPath: "styles/root-next.css" } };
    // The registry's boot build stands in for a save's css compile, held until the first shell is built.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
const { generation, needs, cssAssets } = JSON.parse(process.argv[2]);
fs.appendFileSync(${JSON.stringify(ledger)}, needs.join(",") + " " + JSON.stringify(cssAssets) + "\\n");
const orphaned = () => process.exit(1);
process.on("disconnect", orphaned);
const deadline = Date.now() + 15_000;
if (needs.includes("ssr")) while (!fs.existsSync(${JSON.stringify(gate)}) && Date.now() < deadline) await Bun.sleep(20);
const css = needs.includes("ssr") ? { cssAssets: ${JSON.stringify(landed)} } : {};
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] }, ...css } });
process.off("disconnect", orphaned);
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), pageRendering("null"));
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
        AKAN_DEV_CSR_PATCHER: "off",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const answers = () => messages.filter((message) => message.type === "build-csr-res");
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      proc.send({ type: "build-csr", id: 7, reason: "mcp app view", shell: true } satisfies BuilderMessage);
      await until(proc, "the first build-csr-res", () => answers().length === 1);
      await writeText(gate, "");
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      proc.send({ type: "build-csr", id: 8, reason: "mcp app view", shell: true } satisfies BuilderMessage);
      await until(proc, "the second build-csr-res", () => answers().length === 2);
    } finally {
      await writeText(gate, "");
      proc.kill();
      await proc.exited;
    }
    expect(answers()).toEqual([
      { type: "build-csr-res", id: 7, ok: true },
      { type: "build-csr-res", id: 8, ok: true },
    ]);
    const shells = (await Bun.file(ledger).text()).split("\n").filter((line) => line.startsWith("shell "));
    expect(shells).toEqual(["shell null", `shell ${JSON.stringify(landed)}`]);
  }, 90_000);

  test("a killed boot build is tried again after the crash window, before boot-armed; a route build's check waits likewise", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const runs = path.join(root, "ssr-runs.log");
    // The first two registry builds are killed (the boot build and its retry), the third succeeds.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
const { generation, needs } = JSON.parse(process.argv[2]);
if (needs.includes("ssr")) {
  fs.appendFileSync(${JSON.stringify(runs)}, Date.now() + "\\n");
  if (fs.readFileSync(${JSON.stringify(runs)}, "utf8").trim().split("\\n").length <= 2) process.exit(1);
}
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    const page = path.join(appDir, "page/_index.tsx");
    await writeText(page, pageRendering("<Card />", 'import { Card } from "../ui/Card";\n'));
    await writeText(path.join(appDir, "ui/Card.tsx"), '"use client";\nexport const Card = () => null;\n');

    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
        AKAN_DEV_SSR_CRASH_RETRY_MS: String(crashWindowMs),
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const ssrRuns = async () =>
      (await Bun.file(runs).exists()) ? (await Bun.file(runs).text()).trim().split("\n").map(Number) : [];
    try {
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      const [first = 0, second = 0] = await ssrRuns();
      expect(await ssrRuns()).toHaveLength(2);
      expect(second - first).toBeGreaterThanOrEqual(crashWindowMs - 500);
      proc.send({
        type: "build-route",
        id: 1,
        routeId: "page:/",
        seeds: [page],
        knownEntries: [],
        generation: 3,
      } satisfies BuilderReq);
      await until(proc, "build-route-res", () => messages.some((message) => message.type === "build-route-res"));
      expect(messages.find((message) => message.type === "build-route-res")).toMatchObject({ ok: true });
      const deadline = Date.now() + 15_000;
      while ((await ssrRuns()).length < 3 && Date.now() < deadline) await wait(100);
      const [, retried = 0, third = 0] = await ssrRuns();
      expect(third - retried).toBeGreaterThanOrEqual(crashWindowMs - 500);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 60_000);

  test("a route build's check whose own worker is killed is tried again after the crash window", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const runs = path.join(root, "ssr-runs.log");
    // The boot build succeeds, the route check's worker is killed, and the retry after the window succeeds.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
const { generation, needs } = JSON.parse(process.argv[2]);
if (needs.includes("ssr")) {
  fs.appendFileSync(${JSON.stringify(runs)}, Date.now() + "\\n");
  if (fs.readFileSync(${JSON.stringify(runs)}, "utf8").trim().split("\\n").length === 2) process.exit(1);
}
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    const page = path.join(appDir, "page/_index.tsx");
    await writeText(page, pageRendering("<Card />", 'import { Card } from "../ui/Card";\n'));
    await writeText(path.join(appDir, "ui/Card.tsx"), '"use client";\nexport const Card = () => null;\n');

    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
        AKAN_DEV_SSR_CRASH_RETRY_MS: String(crashWindowMs),
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const ssrRuns = async () =>
      (await Bun.file(runs).exists()) ? (await Bun.file(runs).text()).trim().split("\n").map(Number) : [];
    try {
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      proc.send({
        type: "build-route",
        id: 1,
        routeId: "page:/",
        seeds: [page],
        knownEntries: [],
        generation: 3,
      } satisfies BuilderReq);
      await until(proc, "build-route-res", () => messages.some((message) => message.type === "build-route-res"));
      const deadline = Date.now() + 20_000;
      while ((await ssrRuns()).length < 3 && Date.now() < deadline) await wait(100);
      const [, killed = 0, retried = 0] = await ssrRuns();
      expect(retried - killed).toBeGreaterThanOrEqual(crashWindowMs - 500);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 60_000);

  test("a route build's registry check that has nothing to add reports no ssr status, so it cannot hide a failure", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    // The registry's own build is the real worker's; the rest is stood in for, as a boot build needs a whole app.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation, needs } = JSON.parse(process.argv[2]);
if (needs.includes("ssr")) await import(${JSON.stringify(path.join(import.meta.dir, "buildBatch.proc.ts"))});
else {
  process.once("disconnect", () => {});
  process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
}
`,
    );
    await writeText(path.join(appDir, "env/env.client.ts"), "export const env = {} as const;\n");
    const page = path.join(appDir, "page/_index.tsx");
    await writeText(page, pageRendering("<Card />", 'import { Card } from "../ui/Card";\n'));
    await writeText(path.join(appDir, "ui/Card.tsx"), '"use client";\nexport const Card = () => null;\n');

    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const ssrStatuses = () =>
      messages.filter((message) => message.type === "build-status" && message.data.phase === "ssr");
    try {
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      expect(messages.some((message) => message.type === "ssr-updated")).toBe(true);
      const before = ssrStatuses().length;
      proc.send({
        type: "build-route",
        id: 1,
        routeId: "page:/",
        seeds: [page],
        knownEntries: [],
        generation: 3,
      } satisfies BuilderReq);
      await until(proc, "build-route-res", () => messages.some((message) => message.type === "build-route-res"));
      expect(messages.find((message) => message.type === "build-route-res")).toMatchObject({ ok: true });
      await wait(200);
      expect(ssrStatuses().length).toBe(before);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 60_000);

  test("a route whose client entries an earlier route built still reads their dictionary groups, and one this builder never built loads the whole file", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation, needs } = JSON.parse(process.argv[2]);
if (needs.includes("ssr")) await import(${JSON.stringify(path.join(import.meta.dir, "buildBatch.proc.ts"))});
else {
  process.once("disconnect", () => {});
  process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
}
`,
    );
    await writeText(path.join(appDir, "akan.config.ts"), "export default {};\n");
    await writeText(path.join(appDir, "env/env.client.ts"), "export const env = {} as const;\n");
    const pages = {
      first: path.join(appDir, "page/_index.tsx"),
      same: path.join(appDir, "page/same.tsx"),
      more: path.join(appDir, "page/more.tsx"),
      lone: path.join(appDir, "page/lone.tsx"),
    };
    await writeText(pages.lone, 'import { Lone } from "../ui/Lone";\nexport default Lone;\n');
    await writeText(pages.first, 'import { Card } from "../ui/Card";\nexport default Card;\n');
    await writeText(pages.same, 'import { Card } from "../ui/Card";\nexport default Card;\n');
    await writeText(
      pages.more,
      'import { Card } from "../ui/Card";\nimport { Note } from "../ui/Note";\nexport default () => [Card, Note];\n',
    );
    const card = path.join(appDir, "ui/Card.tsx");
    await writeText(card, '"use client";\nimport { Label } from "./Label";\nexport const Card = () => Label();\n');
    await writeText(
      path.join(appDir, "ui/Label.tsx"),
      'declare const l: (key: string) => string;\nexport const Label = () => l("memo.title");\n',
    );
    await writeText(path.join(appDir, "ui/Note.tsx"), '"use client";\nexport const Note = () => null;\n');
    const lone = path.join(appDir, "ui/Lone.tsx");
    await writeText(lone, '"use client";\nexport const Lone = () => null;\n');

    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const buildRoute = async (id: number, routeId: string, seed: string, knownEntries: string[]) => {
      proc.send({ type: "build-route", id, routeId, seeds: [seed], knownEntries, generation: 3 } satisfies BuilderReq);
      await until(proc, `build-route-res ${id}`, () =>
        messages.some((message) => message.type === "build-route-res" && message.id === id),
      );
      const res = messages.find((message) => message.type === "build-route-res" && message.id === id);
      if (res?.type !== "build-route-res" || !res.ok) throw new Error(`route ${routeId} did not build`);
      return res.data;
    };
    try {
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      const first = await buildRoute(1, "page:/", pages.first, []);
      expect(first.newEntries).toEqual([card]);
      expect(first.dictionaryGroups).toEqual(["base", "memo"]);
      expect((await buildRoute(2, "page:/more", pages.more, [card])).dictionaryGroups).toEqual(["base", "memo"]);
      expect((await buildRoute(3, "page:/same", pages.same, [card])).dictionaryGroups).toEqual(["base", "memo"]);
      expect((await buildRoute(4, "page:/lone", pages.lone, [lone])).dictionaryGroups).toBeNull();
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 60_000);

  test("a signal save rides every pages batch until one builds green, through the builder that saw it", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const ledger = path.join(root, "batches.log");
    const tries = path.join(root, "metadata-tries");
    const page = path.join(appDir, "page/_index.tsx");
    // A stand-in batch: the first pages build carrying metadata fails, the second builds its pages but not its SSR
    // registry, and every pages batch logs the metadata it carried and what the page renders.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
import path from "node:path";
const { generation, needs, metadata } = JSON.parse(process.argv[2]);
const rendering = fs.readFileSync(${JSON.stringify(page)}, "utf8").match(/render\\(\\(\\) => (\\w+)\\)/)?.[1];
if (needs.includes("pages")) fs.appendFileSync(${JSON.stringify(ledger)}, JSON.stringify({ generation, rendering, metadata: (metadata ?? []).map((file) => path.basename(file)) }) + "\\n");
const carried = needs.includes("pages") && !!metadata;
const tried = carried && fs.existsSync(${JSON.stringify(tries)}) ? fs.readFileSync(${JSON.stringify(tries)}, "utf8").length : 0;
if (carried) fs.appendFileSync(${JSON.stringify(tries)}, "x");
const errors = !carried ? {} : tried === 0 ? { pages: "the pages build is broken" } : tried === 1 ? { ssr: "the SSR registry is broken" } : {};
process.once("disconnect", () => {});
if (needs.includes("pages")) process.send({ type: "build-status", data: { generation, phase: "pages", ok: !errors.pages, files: [] } });
process.send({ type: "build-batch-result", data: { generation, errors, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    const signal = path.join(appDir, "lib/demo/demo.signal.ts");
    await writeText(page, pageRendering("null"));
    await writeText(signal, "export const signal = 0;\n");
    await writeText(
      path.join(appDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { target: "ESNext", paths: { "@apps/*": ["./apps/*"] } } }),
    );
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_DEV_CSR_PATCHER: "off",
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const pagesBatches = () =>
      linesOf(ledger).map((line) => JSON.parse(line) as { generation: number; rendering: string; metadata: string[] });
    const pagesStatuses = () =>
      messages.flatMap((message) =>
        message.type === "build-status" && message.data.phase === "pages" ? [message.data] : [],
      );
    //? What was built, not how often: a busy machine may build one save twice.
    const reported = (rendering: string) =>
      pagesBatches().some(
        (batch) => batch.rendering === rendering && pagesStatuses().some((it) => it.generation === batch.generation),
      );
    try {
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      await writeText(signal, "export const signal = 1;\n");
      await until(proc, "the signal save's pages status", () => pagesStatuses().length > 0);
      await writeText(page, pageRendering("1"));
      await until(proc, "the next save's pages status", () => reported("1"));
      await writeText(page, pageRendering("2"));
      await until(proc, "the third save's pages status", () => reported("2"));
      await writeText(page, pageRendering("3"));
      await until(proc, "the fourth save's pages status", () => reported("3"));
    } finally {
      proc.kill();
      await proc.exited;
    }
    const [first, ...later] = pagesStatuses().map((status) => status.ok);
    expect(first).toBe(false);
    expect(later).not.toContain(false);
    const carried = pagesBatches().map((batch) => batch.metadata.join(","));
    expect(carried.slice(0, 3)).toEqual(["demo.signal.ts", "demo.signal.ts", "demo.signal.ts"]);
    expect(new Set(carried.slice(3))).toEqual(new Set([""]));
    expect(messages.filter((message) => message.type === "builder-ready")).toHaveLength(1);
  }, 60_000);

  test("the first page's client bundle is built while the boot build runs, and a save made since is in the answer", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const ledger = path.join(root, "boot.log");
    const page = path.join(appDir, "page/_index.tsx");
    const card = path.join(appDir, "ui/Card.tsx");
    const cardReading = (text: string) => `"use client";\nexport const Card = () => "${text}";\n`;
    // A stand-in boot build that ends only once the resident builder has written the card's bundle beside it.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
const { generation, needs, clientEntriesFile } = JSON.parse(process.argv[2]);
const say = (line) => fs.appendFileSync(${JSON.stringify(ledger)}, line + "\\n");
const bundles = ${JSON.stringify(path.join(appDir, ".akan/artifact/client-ssr"))};
const built = () => (fs.existsSync(bundles) ? fs.readdirSync(bundles).filter((name) => name.endsWith(".js")) : []);
if (needs.includes("base")) {
  for (let waited = 0; waited < 15_000 && built().length === 0; waited += 50) await Bun.sleep(50);
  say(built().length > 0 ? "base ended after the client bundle" : "base ended alone");
}
if (needs.includes("ssr")) say("ssr " + (clientEntriesFile ? fs.readFileSync(clientEntriesFile, "utf8") : "finds its own"));
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(page, pageRendering("<Card />", 'import { Card } from "../ui/Card";\n'));
    await writeText(card, cardReading("first"));
    await writeText(
      path.join(appDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { target: "ESNext", paths: { "@apps/*": ["./apps/*"] } } }),
    );
    await writeText(path.join(appDir, "env/env.client.ts"), "export const env = {};\n");
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const seeds = [path.join(appDir, ".akan/generated/root-layouts/__root_layout.tsx"), page];
    const answered = async (id: number) => {
      proc.send({
        type: "build-route",
        id,
        routeId: "/",
        seeds,
        graphSeeds: seeds,
        knownEntries: [],
        generation: 0,
      } satisfies BuilderReq);
      const answer = () => messages.find((message) => message.type === "build-route-res" && message.id === id);
      await until(proc, `the answer to route build ${id}`, () => answer() !== undefined);
      const res = answer();
      if (res?.type !== "build-route-res" || !res.ok)
        throw new Error(`route build ${id} failed: ${JSON.stringify(res)}`);
      const rows = Object.values(res.data.ssrManifestDelta).flatMap((byName) => Object.values(byName));
      return readFileSync(rows.find((row) => row.name === "Card")?.id ?? "", "utf8");
    };
    try {
      await until(proc, "boot-armed", () => messages.some((message) => message.type === "boot-armed"));
      const [base, ssr = "", ...others] = linesOf(ledger);
      expect([base, others]).toEqual(["base ended after the client bundle", []]);
      expect(ssr).toStartWith("ssr [");
      expect((JSON.parse(ssr.slice("ssr ".length)) as string[]).map((entry) => path.normalize(entry))).toContain(card);
      expect(await answered(1)).toContain("first");

      await writeText(card, cardReading("second"));
      await until(proc, "the save", () => messages.some((message) => message.type === "invalidate"));
      expect(await answered(2)).toContain("second");
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 90_000);

  test("a slice added after the first route build is in the server's copy of the client code, without a new builder", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation } = JSON.parse(process.argv[2]);
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    const page = path.join(appDir, "page/_index.tsx");
    const signal = path.join(appDir, "lib/memo/memo.signal.ts");
    const slices = (...names: string[]) =>
      `export const memo = { slice: { ${names.map((name) => `${name}: { args: [] }`).join(", ")} } };\n`;
    for (const [file, source] of Object.entries({
      "page/_index.tsx": pageRendering("<Card />", 'import { Card } from "../ui/Card";\n'),
      "ui/Card.tsx": '"use client";\nexport const Card = () => "card";\n',
      "lib/memo/memo.signal.ts": slices("inPublic"),
      "lib/sig.ts": `import { memo } from "./memo/memo.signal";
export const fetch = { ownSerializedSignal: { memo } };
export const getSerializedSignal = () => fetch.ownSerializedSignal;
export const getSerializedSignalOf = (name: string) => (name === "memo" ? { memo } : {});
`,
      "lib/useClient.ts": `import { getSerializedSignal } from "./sig" with { type: "macro" };
export const sig = Object.freeze(getSerializedSignal());
`,
      "lib/st.ts": 'import { sig } from "./useClient";\nexport const st = Object.freeze({ sig });\n',
      "tsconfig.json": JSON.stringify({
        compilerOptions: { target: "ESNext", baseUrl: "../..", paths: { "@apps/*": ["./apps/*"] } },
      }),
      "env/env.client.ts": "export const env = {};\n",
    }))
      await writeText(path.join(appDir, file), source);
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_WATCH: "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    const slicesBuilt = async (id: number) => {
      const seeds = [path.join(appDir, ".akan/generated/root-layouts/__root_layout.tsx"), page];
      proc.send({ type: "build-route", id, routeId: "/", seeds, knownEntries: [], generation: 0 } satisfies BuilderReq);
      const answer = () => messages.find((message) => message.type === "build-route-res" && message.id === id);
      await until(proc, `the answer to route build ${id}`, () => answer() !== undefined);
      const res = answer();
      if (res?.type !== "build-route-res" || !res.ok)
        throw new Error(`route build ${id} failed: ${JSON.stringify(res)}`);
      const rows = Object.values(res.data.ssrManifestDelta).flatMap((byName) => Object.values(byName));
      const bundle = readFileSync(rows.find((row) => row.name === "Card")?.id ?? "", "utf8");
      return ["inPublic", "inMine", "inTeam"].filter((name) => new RegExp(`\\b${name}\\b`).test(bundle));
    };
    try {
      await until(proc, "builder-ready", () => messages.some((message) => message.type === "builder-ready"));
      expect(await slicesBuilt(1)).toEqual(["inPublic"]);

      await writeText(signal, slices("inPublic", "inMine"));
      expect(await slicesBuilt(2)).toEqual(["inPublic", "inMine"]);

      await writeText(signal, slices("inPublic", "inTeam"));
      expect(await slicesBuilt(3)).toEqual(["inPublic", "inTeam"]);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 90_000);

  test("a page saved while the boot build runs is built once the builder watches", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const ledger = path.join(root, "renderings.log");
    const page = path.join(appDir, "page/_index.tsx");
    // A stand-in batch that reads the page at once; the boot build then takes its time over the rest.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
const { generation, needs } = JSON.parse(process.argv[2]);
const rendering = fs.readFileSync(${JSON.stringify(page)}, "utf8").match(/render\\(\\(\\) => (\\w+)\\)/)?.[1];
const phase = ["base", "pages"].find((need) => needs.includes(need));
if (phase) fs.appendFileSync(${JSON.stringify(ledger)}, phase + " " + rendering + "\\n");
if (phase === "base") await Bun.sleep(500);
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors: {}, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(page, pageRendering("1"));
    await writeText(
      path.join(appDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { target: "ESNext", paths: { "@apps/*": ["./apps/*"] } } }),
    );
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_DEV_CSR_PATCHER: "off",
      },
      stdio: ["ignore", "ignore", "pipe"],
      serialization: "advanced",
      ipc: () => undefined,
    });
    try {
      await until(proc, "the boot build's reading of the page", () => linesOf(ledger).includes("base 1"));
      await writeText(page, pageRendering("2"));
      await until(proc, "a pages build of the save", () => linesOf(ledger).includes("pages 2"), 15_000);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 60_000);

  test("a failed boot build waits for the save that fixes it, and the builder it recovers continues the generation and watches", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const ledger = path.join(root, "batches.log");
    const fixed = path.join(root, "boot-fixed");
    // A stand-in batch: the boot build fails until the fix lands, and every batch logs its needs and generation.
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `import fs from "node:fs";
const { generation, needs } = JSON.parse(process.argv[2]);
fs.appendFileSync(${JSON.stringify(ledger)}, needs.join(",") + " " + generation + "\\n");
const errors = needs.includes("base") && !fs.existsSync(${JSON.stringify(fixed)}) ? { base: "the boot is broken" } : {};
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    const page = path.join(appDir, "page/_index.tsx");
    await writeText(page, pageRendering("null"));
    const messages: BuilderMessage[] = [];
    const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
      cwd: appDir,
      env: {
        ...process.env,
        AKAN_WORKSPACE_ROOT: root,
        AKAN_PUBLIC_APP_NAME: "demo",
        AKAN_PUBLIC_REPO_NAME: "repo",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "local",
        AKAN_BUILDER_INITIAL_GENERATION: "5",
        AKAN_DEV_CSR_PATCHER: "off",
        AKAN_LOG_STDOUT_LEVEL: "info",
      },
      stdio: ["ignore", "pipe", "ignore"],
      serialization: "advanced",
      ipc: (message: BuilderMessage) => {
        messages.push(message);
      },
    });
    let stdout = "";
    const decoder = new TextDecoder();
    const reading = (async () => {
      for await (const chunk of proc.stdout) stdout += decoder.decode(chunk, { stream: true });
    })();
    const sent = (type: BuilderMessage["type"]) => messages.filter((message) => message.type === type);
    try {
      await until(proc, "boot-armed", () => sent("boot-armed").length === 1);
      proc.send({ type: "build-graph", id: 1 } satisfies BuilderMessage);
      await until(proc, "build-graph-res", () => sent("build-graph-res").length === 1);
      //? Degraded mode sends boot-armed before its watcher starts, and a save made before then is never seen.
      await until(proc, "the degraded watcher's log line", () => stdout.includes("[degraded] watching"));
      await writeText(fixed, "");
      await writeText(page, pageRendering("1"));
      await until(proc, "the recovered builder's boot-armed", () => sent("boot-armed").length === 2);
      await writeText(page, pageRendering("2"));
      await until(proc, "the recovered builder's invalidate", () =>
        messages.some((message) => message.type === "invalidate" && message.generation === 9),
      );
    } finally {
      proc.kill();
      await proc.exited;
      await reading;
    }
    expect(sent("build-status")[0]).toMatchObject({
      data: { generation: 6, phase: "pages", ok: false, message: "Boot build failed: the boot is broken" },
    });
    expect(sent("build-graph-res")[0]).toMatchObject({
      id: 1,
      ok: false,
      error: expect.stringContaining("recovering from a failed boot build"),
    });
    expect(sent("builder-ready")).toHaveLength(2);
    expect((await Bun.file(ledger).text()).trim().split("\n").slice(0, 4)).toEqual([
      "base 0",
      "base 0",
      "pages,css 8",
      "ssr 8",
    ]);
  }, 60_000);

  test("names the sync for a module that came while no builder ran, and for one that comes after a failed boot", async () => {
    const { root } = await tempApp();
    const appDir = path.join(root, "apps/demo");
    const module = async (name: string) =>
      await writeText(path.join(appDir, `lib/${name}/${name}.constant.ts`), "export {};\n");
    const hintOf = (name: string) =>
      `apps/demo/lib/${name}/${name}.constant.ts is in no generated list of apps/demo/lib, so the app runs without it: run \`akan sync demo\`.`;
    await writeText(
      path.join(root, "pkgs/@akanjs/devkit/incrementalBuilder/buildBatch.proc.ts"),
      `const { generation } = JSON.parse(process.argv[2]);
const errors = process.env.AKAN_TEST_BOOT === "broken" ? { base: "the boot is broken" } : {};
process.once("disconnect", () => {});
process.send({ type: "build-batch-result", data: { generation, errors, artifact: {}, optimizedFonts: { css: "", files: [] } } });
`,
    );
    await writeText(path.join(appDir, "page/_index.tsx"), pageRendering("null"));
    await writeText(
      path.join(appDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { target: "ESNext", paths: { "@apps/*": ["./apps/*"] } } }),
    );
    await writeText(path.join(appDir, "lib/cnst.ts"), 'import * as listedCnst from "./listed/listed.constant";\n');
    await module("listed");
    await module("pulled");
    for (const [boot, later] of [
      ["green", "second"],
      ["broken", "third"],
    ] as const) {
      const proc = Bun.spawn(["bun", path.join(import.meta.dir, "incrementalBuilder.proc.ts")], {
        cwd: appDir,
        env: {
          ...process.env,
          AKAN_WORKSPACE_ROOT: root,
          AKAN_PUBLIC_APP_NAME: "demo",
          AKAN_PUBLIC_REPO_NAME: "repo",
          AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
          AKAN_PUBLIC_ENV: "local",
          AKAN_DEV_CSR_PATCHER: "off",
          AKAN_LOG_STDOUT_LEVEL: "verbose",
          AKAN_TEST_BOOT: boot,
        },
        stdio: ["ignore", "pipe", "ignore"],
        serialization: "advanced",
        ipc: () => undefined,
      });
      let stdout = "";
      const decoder = new TextDecoder();
      const reading = (async () => {
        for await (const chunk of proc.stdout) stdout += decoder.decode(chunk, { stream: true });
      })();
      try {
        await until(proc, `the ${boot} builder's watcher`, () => stdout.includes("watching "));
        await until(proc, `the ${boot} builder's hint for what came before it`, () =>
          stdout.includes("pulled.constant.ts"),
        );
        await module(later);
        await until(proc, `the ${boot} builder's hint for what came after`, () => stdout.includes(hintOf(later)));
      } finally {
        proc.kill();
        await proc.exited;
        await reading;
      }
      expect(stdout).not.toContain("listed.constant.ts");
    }
  }, 90_000);
});
