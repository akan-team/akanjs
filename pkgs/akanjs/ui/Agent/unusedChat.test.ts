import { expect, test } from "bun:test";
import path from "node:path";

test("a page that draws no chat is built without one", async () => {
  const entry = path.join(import.meta.dir, "unusedChat.entry.ts");
  const { metafile } = await Bun.build({
    entrypoints: [entry],
    files: { [entry]: `import { Button } from "../index"; console.info(Button);` },
    target: "browser",
    splitting: true,
    minify: true,
    metafile: true,
    external: ["react", "react/*", "react-dom", "react-dom/*"],
  });
  const written = Object.values(metafile?.outputs ?? {}).flatMap(({ inputs }) =>
    Object.entries(inputs).flatMap(([file, { bytesInOutput }]) => (bytesInOutput > 0 ? [path.resolve(file)] : [])),
  );
  const ofChat = ["ChatBody.tsx", "Launcher.tsx", "RichInput.tsx"].map((part) => path.join(import.meta.dir, part));

  expect(written).toContain(path.resolve(import.meta.dir, "../Button.tsx"));
  expect(ofChat.filter((file) => written.includes(file))).toEqual([]);
});
