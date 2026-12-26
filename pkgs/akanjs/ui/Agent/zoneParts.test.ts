import { expect, test } from "bun:test";
import path from "node:path";

test("a page with a session of its own fetches what a turn and a summary take only once there is one", async () => {
  const entry = path.join(import.meta.dir, "zoneParts.entry.ts");
  const { metafile } = await Bun.build({
    entrypoints: [entry],
    files: { [entry]: `import { Zone } from "./Zone"; console.info(Zone);` },
    target: "browser",
    splitting: true,
    minify: true,
    metafile: true,
    external: ["react", "react/*", "react-dom", "react-dom/*"],
  });
  const outputs = metafile?.outputs ?? {};
  const first = new Set<string>();
  const follow = (file: string) => {
    if (first.has(file) || !outputs[file]) return;
    first.add(file);
    for (const { path: next, kind } of outputs[file].imports) if (kind === "import-statement") follow(next);
  };
  follow(Object.keys(outputs).find((file) => outputs[file]?.entryPoint?.endsWith("zoneParts.entry.ts")) ?? "");
  const held = [...first].flatMap((file) =>
    Object.entries(outputs[file]?.inputs ?? {}).flatMap(([input, { bytesInOutput }]) =>
      bytesInOutput > 0 ? [path.resolve(input)] : [],
    ),
  );
  const session = path.resolve(import.meta.dir, "../../../use-agentic");

  expect(held).toContain(path.join(session, "AgentSession.ts"));
  const late = [
    path.join(import.meta.dir, "appTurn.ts"),
    path.join(session, "httpRunner.ts"),
    path.join(session, "wire/Compaction.ts"),
  ];
  expect(late.filter((file) => held.includes(file))).toEqual([]);
});
