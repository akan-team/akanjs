import { expect, test } from "bun:test";
import path from "node:path";

test("a page that offers state and tools but holds no agent carries none of the agent", async () => {
  const page = path.join(import.meta.dir, "page.ts");
  const { metafile } = await Bun.build({
    entrypoints: [page],
    files: {
      [page]: `import { useAgentState, useAgentTool } from "./index"; console.log(useAgentState, useAgentTool);`,
    },
    target: "browser",
    external: ["react"],
    minify: true,
    metafile: true,
  });
  const kept = Object.values(metafile?.outputs ?? {})
    .flatMap(({ inputs }) => Object.entries(inputs))
    .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
    .map(([file]) => path.basename(file, ".ts"));
  expect(kept).toContain("useAgentTool");
  const agent = ["ToolRunner", "AgentSession", "Transcript", "Compaction", "ToolOutput"];
  expect(kept.filter((file) => agent.includes(file))).toEqual([]);
});

test("a page that loads its chat later leaves the chat's session to the chat", async () => {
  const [page, chat] = ["page.ts", "chat.ts"].map((file) => path.join(import.meta.dir, file)) as [string, string];
  const { metafile } = await Bun.build({
    entrypoints: [page],
    files: {
      [page]: `import { useAgentGuide } from "./index"; console.log(useAgentGuide, () => import("./chat.ts"));`,
      [chat]: `export { AgentSession } from "./index";`,
    },
    target: "browser",
    external: ["react"],
    splitting: true,
    metafile: true,
  });
  const outputs = metafile?.outputs ?? {};
  const first = new Set(Object.keys(outputs).filter((file) => outputs[file]?.entryPoint?.endsWith("page.ts")));
  for (const file of first)
    for (const { path: to, kind } of outputs[file]?.imports ?? []) if (kind === "import-statement") first.add(to);
  const inFirst = [...first].flatMap((file) => Object.keys(outputs[file]?.inputs ?? {}));
  const has = (inputs: string[], name: string) => inputs.some((file) => path.basename(file) === name);
  expect(has(inFirst, "useAgentGuide.ts")).toBe(true);
  expect(has(inFirst, "AgentSession.ts")).toBe(false);
  expect(
    has(
      Object.values(outputs).flatMap(({ inputs }) => Object.keys(inputs)),
      "AgentSession.ts",
    ),
  ).toBe(true);
});

test("no file does anything by being imported, which package.json tells a bundler", async () => {
  const doing: string[] = [];
  for (const file of new Bun.Glob("**/*.{ts,tsx}").scanSync(import.meta.dir)) {
    if (/(^|\/)(test|node_modules)\/|\.test\./.test(file.replaceAll("\\", "/"))) continue;
    const lines = (await Bun.file(path.join(import.meta.dir, file)).text()).split("\n");
    const declares =
      /^(\s|$|\/|[)}\]>`"]|import (?!["'])|(export|const|let|class|abstract|interface|type|function|async|enum) )/;
    doing.push(...lines.filter((line) => !declares.test(line)).map((line) => `${file}: ${line}`));
  }
  expect(doing).toEqual([]);
});
