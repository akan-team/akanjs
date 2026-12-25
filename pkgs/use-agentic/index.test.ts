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
