import { expect, test } from "bun:test";
import path from "node:path";

test("a toggle is built without the inputs", async () => {
  const entry = path.join(import.meta.dir, "toggle.entry.ts");
  const { metafile } = await Bun.build({
    entrypoints: [entry],
    files: { [entry]: `import { ToggleSelect } from "./ToggleSelect"; console.info(ToggleSelect);` },
    target: "browser",
    minify: true,
    metafile: true,
    external: ["react", "react/*", "react-dom", "react-dom/*"],
  });
  const files = Object.keys(metafile?.inputs ?? {}).map((file) => path.basename(file));
  expect(files).toContain("InvalidMessage.tsx");
  expect(files.filter((file) => ["Input.tsx", "typedNumber.ts"].includes(file))).toEqual([]);
});
